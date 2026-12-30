package mail

import (
	"context"
	"errors"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/atrest"
	"github.com/IAMichan/atrium/core/internal/events"
)

func outlookMicrosoft(t *testing.T) *fakeMicrosoft {
	t.Helper()
	f := startMicrosoft(t)
	// Use a fully qualified name for the test server, with the same certificate.
	microsoftIMAP.Host = "localhost."
	old := allowedPeer
	allowedPeer = func(netip.Addr) bool { return true }
	t.Cleanup(func() { allowedPeer = old })
	return f
}

func addOutlookGroup(t *testing.T, b *Both) SignInAsk {
	t.Helper()
	withClient(t, b.Service)
	eventually(t, "cloud available", func() bool { return b.CanMoveThere(t.Context()) })
	owner, err := b.Add(t.Context(), New{Provider: ProviderOutlook, Email: me, Name: "Work"})
	if err != nil {
		t.Fatal(err)
	}
	shared, err := b.Add(t.Context(), New{Provider: ProviderOutlook, Email: sharedBox, SessionOf: owner.ID})
	if err != nil {
		t.Fatal(err)
	}
	return SignInAsk{Destination: b.host(), Outlook: []string{owner.ID, shared.ID}}
}

func outlookGroup(t *testing.T) (*fakeMicrosoft, *Both, *Service, *wire, SignInAsk) {
	t.Helper()
	f := outlookMicrosoft(t)
	b, there, w := bothOf(t)
	return f, b, there, w, addOutlookGroup(t, b)
}

func TestOutlookMove(t *testing.T) {
	f, b, there, w, ask := outlookGroup(t)
	ctx := t.Context()
	owner, shared := ask.Outlook[0], ask.Outlook[1]
	if err := b.SetSignature(ctx, shared, "From the team"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.db.w.Exec(`UPDATE mailboxes SET in_group='Team', notify=0`); err != nil {
		t.Fatal(err)
	}
	attempt := func() *SignIn {
		t.Helper()
		in, err := b.StartSignIn(ctx, ask)
		if err != nil {
			t.Fatal(err)
		}
		u, _ := url.Parse(in.URL)
		if u.Query().Get("login_hint") != me || !strings.Contains(u.Query().Get("scope"), scopeSendShared) {
			t.Fatal("wrong sign-in or permissions")
		}
		f.browser(in, nil)
		in, err = b.SignInState(in.ID)
		if err != nil {
			t.Fatal(err)
		}
		return in
	}
	f.mu.Lock()
	f.noShared = true
	f.mu.Unlock()
	if in := attempt(); in.State != SignInFailed || !strings.Contains(in.Error, "65001") {
		t.Fatalf("shared consent: %s %s", in.State, in.Error)
	}
	f.mu.Lock()
	f.noShared = false
	f.mu.Unlock()
	// The owner can sign in, but cannot open the shared mailbox yet.
	if in := attempt(); in.State != SignInFailed || !strings.Contains(in.Error, sharedBox) {
		t.Fatalf("shared mailbox should stop the move: %s %s", in.State, in.Error)
	}
	f.mu.Lock()
	f.allowShared = true
	f.mu.Unlock()
	w.set(false, "HoldOutlook")
	if in := attempt(); in.State != SignInFailed {
		t.Fatalf("lost acknowledgement: %s", in.State)
	}
	if len(own(t, b.Service)) != 2 || len(own(t, there)) != 0 {
		t.Fatal("partial move")
	}
	b.mu.Lock()
	b.known.quiet = time.Time{}
	b.mu.Unlock()
	raw := strings.ReplaceAll(plainMail("ann@example.com", "Cloud test", "text"), "\n", "\r\n")
	if _, err := f.user.Append("INBOX", literal{strings.NewReader(raw)}, &imap.AppendOptions{}); err != nil {
		t.Fatal(err)
	}
	if in := attempt(); in.State != SignInDone || !in.Mailbox.InCloud || in.Mailbox.MovePending || in.Mailbox.ID != owner {
		t.Fatalf("move: %s %s", in.State, in.Error)
	}
	if len(own(t, b.Service)) != 0 || len(own(t, there)) != 2 {
		t.Fatal("wrong place")
	}
	for _, id := range ask.Outlook {
		m, err := there.Mailbox(ctx, id)
		if err != nil || m.Kind != KindIMAP || m.Provider != ProviderMicrosoft || m.URL != "" || !m.InCloud ||
			m.Group != "Team" || m.Notify || (id == shared && m.SessionOf != owner) {
			t.Fatalf("wrong mailbox: %+v %v", m, err)
		}
	}
	if sig, err := there.Signature(ctx, shared); err != nil || sig.Text != "From the team" {
		t.Fatalf("signature: %v", err)
	}
	eventually(t, "mail without the desktop", func() bool {
		list := there.mustList(t, Query{MailboxID: shared})
		return len(list) == 1 && list[0].Subject == "Cloud test"
	})
	if err := there.Send(ctx, Outgoing{MailboxID: shared, To: []Address{{Email: "ann@example.com"}}, Subject: "Reply", Text: "Hello"}); err != nil {
		t.Fatal(err)
	}
	// Losing the cloud's answer after Graph accepted the mail must not trigger a retry.
	w.set(false, "Send")
	err := b.Send(ctx, Outgoing{MailboxID: shared, To: []Address{{Email: "ann@example.com"}}, Subject: "Lost acknowledgement", Text: "Second"})
	if !MaybeSent(err) {
		t.Fatalf("lost send acknowledgement: %v", err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.paths) != 2 || f.paths[0] != "/users/"+sharedBox+"/sendMail" || f.paths[1] != f.paths[0] {
		t.Fatalf("unexpected Graph requests: %v", f.paths)
	}
}

func TestOutlookMoveRequiresTheChosenGroup(t *testing.T) {
	f, b, there, _, ask := outlookGroup(t)
	ctx := t.Context()
	for _, bad := range []SignInAsk{
		{Destination: "other", Outlook: ask.Outlook},
		{Destination: "cloud", Outlook: ask.Outlook[:1]},
		{Destination: "cloud", Outlook: []string{ask.Outlook[1], ask.Outlook[0]}},
	} {
		if _, err := b.StartSignIn(ctx, bad); err == nil {
			t.Fatal("unexpected sign-in")
		}
	}
	in, err := b.StartSignIn(ctx, ask)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = b.db.w.Exec(`INSERT INTO snoozes(mailbox_id,key,until,state) VALUES (?, 'conversation', 9999999999999, 'waiting')`, ask.Outlook[1]); err != nil {
		t.Fatal(err)
	}
	f.browser(in, nil)
	if result, err := b.SignInState(in.ID); err != nil || result.State != SignInFailed {
		t.Fatal("snooze lost")
	}
	if _, err := b.StartSignIn(ctx, ask); !errors.Is(err, errOutlookSnooze) {
		t.Fatal(err)
	}
	if len(own(t, b.Service)) != 2 || len(own(t, there)) != 0 {
		t.Fatal("partial move")
	}
}

func TestOutlookMoveWrongAccountAndChangedGroup(t *testing.T) {
	f, b, there, _, ask := outlookGroup(t)
	ctx := t.Context()
	in, err := b.StartSignIn(ctx, ask)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = b.Add(ctx, New{Provider: ProviderOutlook, Email: "other@example.com", SessionOf: ask.Outlook[0]}); err != nil {
		t.Fatal(err)
	}
	f.browser(in, nil)
	if result, err := b.SignInState(in.ID); err != nil || result.State != SignInFailed || result.Error != errOutlookGroup.Error() {
		t.Fatal("the group changed during sign-in")
	}
	live, err := b.Add(ctx, New{Provider: ProviderOutlookLive, Email: "personal@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	ask.Outlook = []string{live.ID}
	in, err = b.StartSignIn(ctx, ask)
	if err != nil {
		t.Fatal(err)
	}
	f.browser(in, nil)
	if result, err := b.SignInState(in.ID); err != nil || result.State != SignInFailed || !strings.Contains(result.Error, "account") {
		t.Fatal("wrong Microsoft account accepted")
	}
	if len(own(t, b.Service)) != 4 || len(own(t, there)) != 0 {
		t.Fatal("partial move")
	}
}

// The cloud has the group, but the desktop loses its connection before it can activate it.
type beforeStart struct{ *wire }

func (w beforeStart) Ask(ctx context.Context, a Ask) (*Reply, error) {
	if a.Method == "StartBoxes" {
		return nil, ErrUnreached
	}
	return w.wire.Ask(ctx, a)
}

func TestOutlookMoveAcrossRestarts(t *testing.T) {
	f := outlookMicrosoft(t)
	f.allowShared = true
	desk, cloud := t.TempDir(), t.TempDir()
	boot := func(t *testing.T) *Service {
		t.Helper()
		v, err := atrest.New(make([]byte, 32))
		if err != nil {
			t.Fatal(err)
		}
		s, err := Open(t.Context(), Options{Dir: cloud, Server: true, Vault: v, Hub: events.NewHub(), Log: zerolog.Nop()})
		onServer.Store(false)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = s.Close() })
		if err := s.Start(t.Context()); err != nil {
			t.Fatal(err)
		}
		return s
	}
	var ask SignInAsk
	t.Run("interrupted", func(t *testing.T) {
		there := boot(t)
		b := NewBoth(open(t, desk), beforeStart{&wire{there: there}})
		ask = addOutlookGroup(t, b)
		in, err := b.StartSignIn(t.Context(), ask)
		if err != nil {
			t.Fatal(err)
		}
		f.browser(in, nil)
		result, err := b.SignInState(in.ID)
		if err != nil || result.State != SignInDone || result.Mailbox == nil {
			t.Fatalf("sign-in failed: %v", err)
		}
		if !result.Mailbox.MovePending {
			t.Error("claimed the cloud mailbox was ready before activation")
		}
		if len(own(t, b.Service)) != 0 || len(own(t, there)) != 0 {
			t.Error("mailboxes active before confirmation")
		}
	})
	if len(ask.Outlook) == 0 {
		return
	}
	for _, text := range []string{me, sharedBox, "CREATE TABLE"} {
		if name := fileWith(t, cloud, text); name != "" {
			t.Errorf("unsealed pending move in %s", name)
		}
	}
	t.Run("reconnect", func(t *testing.T) {
		there := boot(t)
		b := NewBoth(open(t, desk), &wire{there: there})
		ctx := t.Context()
		if list, err := b.Mailboxes(ctx); err != nil || len(list) != 0 {
			t.Fatalf("expected a pending move: %v", err)
		}
		_, _, updates, stop := b.hub.Subscribe(0)
		defer stop()
		b.finishMoves(ctx)
		b.finishMoves(ctx)
		seen := map[string]int{}
		for len(updates) > 0 {
			e := <-updates
			if m, ok := e.Data.(Mailbox); e.Type == "mail.mailbox" && ok && m.InCloud {
				seen[m.ID]++
			}
		}
		for _, id := range ask.Outlook {
			if seen[id] != 1 {
				t.Errorf("open windows received %d updates for %s", seen[id], id)
			}
		}
		if list, err := b.Mailboxes(ctx); err != nil || len(list) != 2 || !list[0].InCloud || !list[1].InCloud {
			t.Errorf("the desktop still shows %d mailboxes after recovery: %v", len(list), err)
		}
		if pending, err := b.waiting(ctx, "SELECT id FROM departed"); err != nil || len(pending) != 0 {
			t.Errorf("desktop still has a pending move: %v", err)
		}
		if pending, err := there.waiting(ctx, "SELECT id FROM arriving"); err != nil || len(pending) != 0 {
			t.Errorf("cloud still has a pending move: %v", err)
		}
	})
	t.Run("cloud only", func(t *testing.T) {
		raw := strings.ReplaceAll(plainMail("ann@example.com", "After restart", "text"), "\n", "\r\n")
		if _, err := f.user.Append("INBOX", literal{strings.NewReader(raw)}, &imap.AppendOptions{}); err != nil {
			t.Fatal(err)
		}
		there := boot(t)
		for _, id := range ask.Outlook {
			eventually(t, "new mail after restarting the cloud", func() bool {
				list := there.mustList(t, Query{MailboxID: id})
				return len(list) == 1 && list[0].Subject == "After restart"
			})
		}
		if err := there.Send(t.Context(), Outgoing{MailboxID: ask.Outlook[1], To: []Address{{Email: "ann@example.com"}}, Text: "Cloud only"}); err != nil {
			t.Fatal(err)
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		if len(f.paths) != 1 || f.paths[0] != "/users/"+sharedBox+"/sendMail" {
			t.Fatalf("unexpected Graph requests: %v", f.paths)
		}
	})
}
