package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"

	"github.com/IAMichan/atrium/core/internal/mail"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// Mailboxes can be on this computer, and on the always-on Atrium that it follows. The app shows them
// together (mail.Both), so unlike with calendars nothing is passed on as it comes in: this side asks the
// other by the name of a method. A computer that is followed keeps its mailboxes to itself.

const (
	mailThere = "POST /v1/mail/there"
	// maxBundle has room for a mailbox that moves, with the files of its planned mail in base64.
	maxBundle = 256 << 20
)

// mailThereRoutes are open as well on an always-on Atrium: its mailboxes are only there because the
// person put them there. Adding one needs its password, as connecting a calendar does. No answer has a
// password or a sign-in in it. Signing in at Microsoft stays closed, because its page comes back to a
// port on the computer of the person.
var mailThereRoutes = map[string]bool{
	mailThere:                        true,
	"GET /v1/mail/guess":             true,
	"POST /v1/mail/mailboxes":        true, // not every kind, see addMailbox
	"DELETE /v1/mail/mailboxes/{id}": true,
}

// mailLine is how mail.Both reaches the followed Atrium.
type mailLine struct{ s *Server }

func (l mailLine) Host() string { return l.s.shown() }

func (l mailLine) Ask(ctx context.Context, a mail.Ask) (*mail.Reply, error) {
	raw, err := json.Marshal(a)
	if err != nil {
		return nil, err
	}
	_, path, _ := strings.Cut(mailThere, " ")
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, path, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	r.Header.Set("Content-Type", "application/json")
	rec, err := record(http.HandlerFunc(l.s.passOn), r)
	if errors.Is(ctx.Err(), context.Canceled) {
		return nil, ctx.Err()
	}
	if err != nil {
		return nil, mail.ErrUnreached
	}
	switch {
	case rec.status == http.StatusOK:
		var out mail.Reply
		if json.Unmarshal(rec.body.Bytes(), &out) != nil {
			return nil, mail.ErrUnreached // it broke off halfway
		}
		return &out, nil
	case rec.status == http.StatusForbidden || rec.status == http.StatusNotFound:
		return nil, mail.ErrNoMail
	case rec.status == http.StatusBadRequest:
		_, err = rec.result()
		return nil, &mail.Invalid{Message: err.Error()}
	}
	return nil, mail.ErrUnreached
}

// answerMail does what another computer of the person asks about the mailboxes here.
func (s *Server) answerMail(w http.ResponseWriter, r *http.Request) (any, error) {
	if !s.AlwaysOn {
		return nil, mail.ErrNotFound
	}
	var in mail.Ask
	if err := decodeUpTo(w, r, &in, maxBundle); err != nil {
		return nil, err
	}
	return s.Options.Mail.Answer(r.Context(), in)
}

// heardMail remembers how far the news of the followed Atrium was passed on. moving is held while
// mailboxes go there.
type heardMail struct {
	mu   sync.Mutex
	host string
	last uint64

	moving sync.Mutex
}

// mailFromThere says news about the mailboxes of the followed Atrium here as well, for every window and
// every browser that shows this computer. Each window listens to the other side by itself, so the same
// news comes in more than once.
func (s *Server) mailFromThere(e webaccess.Event) {
	if s.Mail == nil || e.Type != "hello" && !strings.HasPrefix(e.Type, "mail.") {
		return
	}
	h := &s.heardMail
	h.mu.Lock()
	defer h.mu.Unlock()
	host := s.shown()
	if h.host != host {
		h.host, h.last = host, 0
	}
	if e.Type == "hello" {
		if e.Seq < h.last { // it started again, and counts from the start
			h.last = 0
		}
		return
	}
	if e.Seq != 0 && e.Seq <= h.last {
		return
	}
	h.last = e.Seq
	if s.Mail.Heard(e.Type) {
		s.Hub.Publish(e.Type, e.Data)
	}
}

// boxHere is a mailbox on this computer, and what keeps it here.
type boxHere struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
	// With are the mailboxes that go along, because they use the same sign-in.
	With []string `json:"with,omitempty"`
	// Outlook names the owner for a separate, interactive Microsoft sign-in.
	Outlook string `json:"outlook,omitempty"`
	// Error says why it cannot move; empty when it can.
	Error string `json:"error,omitempty"`
}

// mailPlaces says which mailboxes are on this computer, and whether they can move.
func (s *Server) mailPlaces(_ http.ResponseWriter, r *http.Request) (any, error) {
	list, err := s.Options.Mail.Mailboxes(r.Context())
	if err != nil {
		return nil, err
	}
	out := struct {
		Destination string    `json:"destination,omitempty"`
		Can         bool      `json:"can"`            // the followed Atrium can have mailboxes
		Name        string    `json:"name,omitempty"` // of that one
		Here        []boxHere `json:"here"`
	}{Here: []boxHere{}}
	if out.Can = s.Mail.CanMoveThere(r.Context()); out.Can {
		out.Destination = s.shown()
	}
	if out.Can && s.Sync != nil {
		if f := s.Sync.Following(); f != nil {
			out.Name = f.Name
		}
	}
	for _, m := range list {
		b := boxHere{ID: m.ID, Name: m.Name, Email: m.Email}
		if m.Kind == mail.KindWeb && (m.Provider == mail.ProviderOutlook || m.Provider == mail.ProviderOutlookLive) {
			b.Outlook = m.SessionOf
			if b.Outlook == "" {
				b.Outlook = m.ID
			}
		}
		for _, g := range mail.Group(list, m.ID) {
			if g.ID != m.ID {
				b.With = append(b.With, g.ID)
			}
			if err := mail.CanMove(g); err != nil && b.Error == "" {
				b.Error = sentence(firstLine(err))
			}
		}
		out.Here = append(out.Here, b)
	}
	return out, nil
}

// moveMailboxes gives mailboxes of this computer to the followed Atrium: the ones that are named, or all.
func (s *Server) moveMailboxes(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		IDs []string `json:"ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if !s.heardMail.moving.TryLock() {
		return nil, badRequest("Mailboxes are being moved already")
	}
	defer s.heardMail.moving.Unlock()
	// What started goes on when the app closes the window.
	ctx := context.WithoutCancel(r.Context())
	if s.shown() == "" {
		return nil, badRequest("Mailboxes can only move to the Cloud while this app shows its chats")
	}
	if !s.Mail.CanMoveThere(ctx) {
		return nil, badRequest(mail.ErrNoMail.Error())
	}
	list, err := s.Options.Mail.Mailboxes(ctx)
	if err != nil {
		return nil, err
	}
	if in.IDs != nil {
		chosen := []mail.Mailbox{}
		for _, id := range in.IDs {
			box, err := s.Options.Mail.Mailbox(ctx, id)
			if err != nil {
				return nil, err
			}
			chosen = append(chosen, box)
		}
		list = chosen
	}
	type left struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Error string `json:"error"`
	}
	out := struct {
		Moved int    `json:"moved"`
		Left  []left `json:"left"`
	}{Left: []left{}}
	before, err := s.Options.Mail.Mailboxes(ctx)
	if err != nil {
		return nil, err
	}
	for _, m := range list {
		if _, err = s.Options.Mail.Mailbox(ctx, m.ID); errors.Is(err, mail.ErrNotFound) {
			continue // it went along with another one
		}
		if err = s.Mail.MoveThere(ctx, m.ID); err != nil {
			out.Left = append(out.Left, left{m.ID, m.Name, sentence(firstLine(err))})
		}
	}
	after, err := s.Options.Mail.Mailboxes(ctx)
	if err != nil {
		return nil, err
	}
	out.Moved = len(before) - len(after)
	return out, nil
}
