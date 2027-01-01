package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"html"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/scam"
)

// Messages that may be a trick get warnings when they are read, so a better check also counts for
// what came in before. Nothing is stored, except that the user said that a message is fine.

const day = int64(24 * time.Hour / time.Millisecond)

// anchor is a link in the HTML of a message.
var anchor = regexp.MustCompile(`(?is)<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)</a>`)

var tags = regexp.MustCompile(`<[^>]*>`)

// shorteners are addresses that a network puts in the place of every link.
var shorteners = []string{"t.co", "lnkd.in"}

// suspect looks at what a message says, without asking who sent it.
func suspect(m *model.Message) []scam.Warning {
	if m.Sender.IsMe || m.Deleted || m.Agent || isFine(m.Fine, m.EditedAt) || m.Network == "t3code" {
		return nil
	}
	switch m.Kind {
	case "text", "media":
	default:
		return nil
	}
	var out []scam.Warning
	links := scam.Find(m.Text)
	if strings.Contains(m.HTML, "<a ") {
		for _, a := range anchor.FindAllStringSubmatch(m.HTML, 50) {
			to, err := url.Parse(html.UnescapeString(a[1]))
			if err != nil || to.Scheme != "http" && to.Scheme != "https" {
				continue
			}
			to = scam.Unwrap(to)
			links = append(links, to)
			if slices.Contains(shorteners, scam.Site(to.Hostname())) || len(out) > 0 {
				continue
			}
			if shown, real, found := scam.Disguised(html.UnescapeString(tags.ReplaceAllString(a[2], "")), to); found {
				out = append(out, scam.FalseLink(shown, real))
			}
		}
	}
	if len(out) == 0 {
		out = scam.Links(links, nil)
	}
	for _, a := range m.Attachments {
		if found := scam.File(a.Name); len(found) > 0 {
			out = append(out, found...)
			break
		}
	}
	return append(out, scam.Words(m.Text)...)
}

// warn puts the warnings on messages. Most messages have none, and cost no query.
func (s *Store) warn(ctx context.Context, db *sql.DB, msgs []*model.Message) error {
	seen := map[[2]string]*acquaintance{}
	for _, m := range msgs {
		found := suspect(m)
		if len(found) == 0 {
			continue
		}
		key := [2]string{m.ChatID, m.Sender.ID}
		a := seen[key]
		if a == nil {
			var err error
			if a, err = acquainted(ctx, db, m); err != nil {
				return err
			}
			seen[key] = a
		}
		if a.kind == model.KindStatus {
			continue
		}
		familiar := a.familiar(m)
		for _, w := range found {
			if w.Always || !familiar {
				m.Warnings = append(m.Warnings, model.Warning{Kind: w.Kind, Text: w.Text})
			}
		}
	}
	return nil
}

// acquaintance is how long the user and a sender have known each other here.
type acquaintance struct {
	kind, network string
	// first and last are when the user wrote to the sender, in their own chats. since is when the
	// sender first wrote in a group.
	first, last, since sql.NullInt64
}

func acquainted(ctx context.Context, db *sql.DB, m *model.Message) (*acquaintance, error) {
	a := acquaintance{network: m.Network}
	err := db.QueryRowContext(ctx, `SELECT c.kind,
		(SELECT MIN(o.ts) FROM chats d JOIN messages o ON o.chat_id = d.id AND o.is_me = 1 WHERE d.other_remote_id = ?1 AND d.network = ?2 AND d.kind = 'dm' AND ?1 <> ''),
		(SELECT MAX(o.ts) FROM chats d JOIN messages o ON o.chat_id = d.id AND o.is_me = 1 WHERE d.other_remote_id = ?1 AND d.network = ?2 AND d.kind = 'dm' AND ?1 <> ''),
		CASE WHEN c.kind = 'group' THEN (SELECT MIN(o.ts) FROM messages o WHERE o.sender_id = ?1 AND o.chat_id = c.id) END
		FROM chats c WHERE c.id = ?3`, m.Sender.ID, m.Network, m.ChatID).Scan(&a.kind, &a.first, &a.last, &a.since)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return &a, err
}

// familiar says that the sender is no stranger. An answer alone does not make them one: somebody who
// is being tricked answers too. So it counts from a few days later, or when they kept in touch for
// long after the message, as with the oldest messages that a network gives.
func (a *acquaintance) familiar(m *model.Message) bool {
	switch {
	case a.kind == model.KindChannel:
		return true // the user chose to follow it
	case a.first.Valid && (a.first.Int64 < m.Timestamp-3*day || a.last.Int64 > m.Timestamp+30*day):
		return true
	case a.kind == "group":
		// Colleagues and the robots at work are no strangers.
		return a.network == "slack" || a.network == "teams" || a.since.Valid && a.since.Int64 < m.Timestamp-7*day
	}
	return false
}

// SetFine says that a message with warnings is fine, or takes that back.
func (s *Store) SetFine(ctx context.Context, messageID string, on bool) (*model.Message, error) {
	patch := map[string]any{"fine": nil}
	if on {
		patch["fine"] = now()
	}
	raw, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	var chatID string
	err = s.w.QueryRowContext(ctx, `
		UPDATE messages SET extra = json_patch(CASE WHEN extra = '' THEN '{}' ELSE extra END, ?1)
		WHERE id = ?2 AND deleted = 0 RETURNING chat_id`, string(raw), messageID).Scan(&chatID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	m, err := s.emitMessage(ctx, messageID)
	if err != nil {
		return nil, err
	}
	_, err = s.emitChat(ctx, chatID) // the list of chats has a mark for it
	return m, err
}

// isFine says that the user called a message fine, and that it did not change after that.
func isFine(at, editedAt int64) bool { return at > 0 && at >= editedAt }

// warnChats marks the chats whose last message has warnings.
func (s *Store) warnChats(ctx context.Context, db *sql.DB, chats []*model.Chat) error {
	var last []*model.Message
	var of []*model.Chat
	for _, c := range chats {
		if c.Last != nil {
			last, of = append(last, c.Last), append(of, c)
		}
	}
	if err := s.warn(ctx, db, last); err != nil {
		return err
	}
	for i, m := range last {
		of[i].LastMessage.Suspicious = len(m.Warnings) > 0
	}
	return nil
}
