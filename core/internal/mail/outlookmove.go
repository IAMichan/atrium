package mail

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
)

var (
	errOutlookGroup  = invalid("The Outlook mailboxes have changed. Open the move window again")
	errOutlookSnooze = invalid("Bring back snoozed mail in these Outlook mailboxes before moving them")
)

// startOutlookMove binds the consent to the displayed destination and the complete sign-in group.
// The local web mailboxes stay as they are until the cloud has checked every address.
func (b *Both) startOutlookMove(ctx context.Context, ask SignInAsk) (*SignIn, error) {
	if b.server || b.demo || ask.Destination == "" || ask.Destination != b.host() || !b.CanMoveThere(ctx) {
		return nil, ErrNoMail
	}
	if len(ask.Outlook) == 0 || len(ask.Outlook) > maxGroup || ask.MailboxID != "" || ask.Email != "" {
		return nil, errOutlookGroup
	}
	load := func(ctx context.Context) ([]Mailbox, error) {
		list, err := b.db.mailboxes(ctx)
		if err != nil {
			return nil, err
		}
		group := Group(list, ask.Outlook[0])
		if len(group) != len(ask.Outlook) || group[0].ID != ask.Outlook[0] || group[0].SessionOf != "" {
			return nil, errOutlookGroup
		}
		for _, m := range group {
			if !slices.Contains(ask.Outlook, m.ID) || m.Kind != KindWeb ||
				(m.Provider != ProviderOutlook && m.Provider != ProviderOutlookLive) {
				return nil, errOutlookGroup
			}
			if slices.ContainsFunc(list, func(o Mailbox) bool {
				return o.Kind == KindIMAP && strings.EqualFold(o.Email, m.Email)
			}) {
				return nil, ErrDuplicate
			}
		}
		return group, b.db.tx(ctx, func(tx *sql.Tx) error { return checkOutlookSource(ctx, tx, group) })
	}
	group, err := load(ctx)
	if err != nil {
		return nil, err
	}
	return b.startSignIn(ctx, SignInAsk{Email: group[0].Email, Outlook: ask.Outlook}, func(ctx context.Context, who string, g grant, _ string, _ int) (*Mailbox, error) {
		current, err := load(ctx)
		if err != nil {
			return nil, err
		}
		if !strings.EqualFold(who, current[0].Email) {
			return nil, invalid("Sign in with the Microsoft account of the Outlook mailbox you chose")
		}
		to := &outlookTaker{taker: &taker{b, ask.Destination}, grant: g}
		if err = b.releaseGroup(ctx, current, to); err != nil {
			return nil, err
		}
		return &to.owner, nil
	}, len(group) > 1)
}

// The page snoozes by conversation and IMAP by message. Never silently lose a reminder.
// Check again in the transaction that removes the local mailboxes.
func checkOutlookSource(ctx context.Context, tx *sql.Tx, group []Mailbox) error {
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM mailboxes WHERE id = ?1 OR session_of = ?1`, group[0].ID).Scan(&count); err != nil {
		return err
	}
	if count != len(group) {
		return errOutlookGroup
	}
	for _, m := range group {
		var snoozed bool
		err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM snoozes WHERE mailbox_id = m.id AND state = ?)
			FROM mailboxes m WHERE id = ? AND kind = ? AND provider = ? AND email = ? AND session_of = ?`,
			snoozeWaiting, m.ID, KindWeb, m.Provider, m.Email, m.SessionOf).Scan(&snoozed)
		if errors.Is(err, sql.ErrNoRows) {
			return errOutlookGroup
		}
		if err != nil {
			return err
		}
		if snoozed {
			return errOutlookSnooze
		}
	}
	return nil
}

// Only the outgoing bundle changes. No page data or browser sign-in belongs to it.
type outlookTaker struct {
	*taker
	grant grant
	owner Mailbox
}

func (t *outlookTaker) Start(ctx context.Context, id string) error {
	err := t.taker.Start(ctx, id)
	t.owner.MovePending = err != nil
	return err
}

func (t *outlookTaker) Hold(ctx context.Context, id string, b Bundle) error {
	for i := range b.Boxes {
		item := &b.Boxes[i]
		old := item.Box
		m, err := prepare(New{Provider: ProviderMicrosoft, Email: old.Email, Name: old.Name, SessionOf: old.SessionOf})
		if err != nil {
			return err
		}
		m.ID, m.Position, m.Group, m.Notify = old.ID, old.Position, old.Group, old.Notify
		m.Color, m.Logo, m.LogoDark = old.Color, old.Logo, old.LogoDark
		item.Box = m
		delete(item.Own, "snoozes")
	}
	first := &b.Boxes[0]
	raw, err := json.Marshal(t.grant)
	if err != nil {
		return err
	}
	first.Secret = string(raw)
	t.owner = first.Box
	t.owner.InCloud, t.owner.State = true, StateConnecting
	err = t.say(ctx, "HoldOutlook", id, b)
	if errors.Is(err, ErrNotFound) {
		return ErrNoMail
	}
	return err
}

// HoldOutlook checks a fresh Microsoft sign-in from the destination before acknowledging the
// move. A separate method makes older servers fail closed instead of skipping this check.
func (s *Service) HoldOutlook(ctx context.Context, id string, b Bundle) error {
	if !s.server || s.demo {
		return ErrNotFound
	}
	if err := b.check(id); err != nil {
		return err
	}
	first := &b.Boxes[0]
	var g grant
	if first.Box.Provider != ProviderMicrosoft || json.Unmarshal([]byte(first.Secret), &g) != nil || !clientID.MatchString(g.Client) || g.Refresh == "" {
		return ErrPassword
	}
	// Check Graph consent without sending a message. The right to send as a specific
	// mailbox is still checked by Exchange when the person actually sends mail.
	scopes := []string{scopeSend}
	if len(b.Boxes) > 1 {
		scopes = append(scopes, scopeSendShared)
	}
	var access string
	for _, scope := range append(scopes, scopeIMAP) {
		a, err := s.microsoft.refresh(ctx, g, scope)
		if err != nil {
			return err
		}
		if a.Refresh != "" {
			g.Refresh = a.Refresh
		}
		access = a.Access
	}
	for i := range b.Boxes {
		m := &b.Boxes[i].Box
		if err := s.checkMicrosoft(ctx, m, access); err != nil {
			return invalid("The Cloud cannot open %s. Check IMAP and mailbox permissions with your administrator", m.Email)
		}
	}
	raw, err := json.Marshal(g)
	if err != nil {
		return err
	}
	first.Secret = string(raw)
	return s.HoldBoxes(ctx, id, b)
}
