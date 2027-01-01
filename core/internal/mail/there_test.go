package mail

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/atrest"
	"github.com/IAMichan/atrium/core/internal/events"
)

// wire is a connection to an always-on Atrium that can break.
type wire struct {
	there *Service

	mu    sync.Mutex
	down  bool
	lose  string // the answer to this method gets lost
	asked []string
}

func (w *wire) Host() string { return "cloud" }

func (w *wire) Ask(ctx context.Context, a Ask) (*Reply, error) {
	w.mu.Lock()
	down, lost := w.down, w.lose == a.Method
	w.asked = append(w.asked, a.Method)
	if lost {
		w.lose = ""
	}
	w.mu.Unlock()
	if down {
		return nil, ErrUnreached
	}
	raw, err := json.Marshal(a)
	if err != nil {
		return nil, err
	}
	var in Ask
	if err = json.Unmarshal(raw, &in); err != nil {
		return nil, err
	}
	r, err := w.there.Answer(ctx, in)
	if err != nil || lost {
		return nil, cmpErr(err, ErrUnreached)
	}
	if raw, err = json.Marshal(r); err != nil {
		return nil, err
	}
	var out Reply
	return &out, json.Unmarshal(raw, &out)
}

func cmpErr(a, b error) error {
	if a != nil {
		return a
	}
	return b
}

func (w *wire) set(down bool, lose string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.down, w.lose = down, lose
}

// bothOf gives a computer that follows an always-on Atrium, and that Atrium. In a test both connect to
// this computer.
func bothOf(t *testing.T) (*Both, *Service, *wire) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	there, err := Open(ctx, Options{Log: zerolog.Nop(), Hub: events.NewHub(), Dir: t.TempDir(), Server: true})
	if err != nil {
		t.Fatal(err)
	}
	onServer.Store(false)
	if err = there.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); _ = there.Close() })
	old := checkMoved
	checkMoved = func(context.Context, *Mailbox, string) error { return nil }
	t.Cleanup(func() { checkMoved = old })
	w := &wire{there: there}
	return NewBoth(open(t, t.TempDir()), w), there, w
}

// silent adds a mailbox that never connects.
func silent(t *testing.T, s *Service, email, sessionOf string) Mailbox {
	t.Helper()
	n := New{Provider: ProviderIMAP, Email: email, Name: email, Password: password,
		IMAP: &Server{"mail.example.com", 993, SecurityTLS}, SMTP: &Server{"mail.example.com", 465, SecurityTLS}}
	secret := password
	if sessionOf != "" || strings.HasPrefix(email, "ms-") {
		n = New{Provider: ProviderMicrosoft, Email: email, Name: email, SessionOf: sessionOf}
		secret = `{"client":"` + testClient + `","refresh":"r"}`
	}
	m, err := prepare(n)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.db.addMailbox(t.Context(), &m); err != nil {
		t.Fatal(err)
	}
	if sessionOf == "" {
		in, err := s.secrets.Set(m.ID, secret)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = s.db.w.Exec(`UPDATE mailboxes SET secret_in = ? WHERE id = ?`, in, m.ID); err != nil {
			t.Fatal(err)
		}
	}
	return m
}

func ids(list []Mailbox) (out []string) {
	for _, m := range list {
		out = append(out, m.ID)
	}
	slices.Sort(out)
	return out
}

func own(t *testing.T, s *Service) []string {
	t.Helper()
	list, err := s.Mailboxes(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return ids(list)
}

func dump(t *testing.T, s *Service, table, id string) string {
	t.Helper()
	tx, err := s.db.r.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	query := `SELECT * FROM ` + table + ` WHERE mailbox_id = ?`
	if table == "outbox_files" {
		query = `SELECT * FROM outbox_files WHERE outbox_id IN (SELECT id FROM outbox WHERE mailbox_id = ?)`
	}
	rows, err := readRows(t.Context(), tx, query, id)
	if err != nil {
		t.Fatal(err)
	}
	return asJSON(rows)
}

func TestAMailboxMovesWithEverythingThatIsPlanned(t *testing.T) {
	b, there, w := bothOf(t)
	box := silent(t, b.Service, "work@example.com", "")
	stays := silent(t, b.Service, "other@example.com", "")
	planned, err := b.Schedule(t.Context(), Outgoing{MailboxID: box.ID, To: []Address{{"Ann", "ann@example.com"}}, Subject: "Later", Text: "x",
		Files: []OutputFile{{"a.txt", "text/plain", []byte("one\x00two")}}}, inAn(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if err = b.SetSignature(t.Context(), box.ID, "Regards"); err != nil {
		t.Fatal(err)
	}
	mine, err := b.SaveRule(t.Context(), Rule{Name: "Mine", MailboxID: box.ID, Enabled: true, When: When{From: []string{"ann"}}, Then: Then{Read: true}})
	if err != nil {
		t.Fatal(err)
	}
	all, err := b.SaveRule(t.Context(), Rule{Name: "All", Enabled: true, When: When{From: []string{"bob"}}, Then: Then{Read: true}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = b.SaveTemplate(t.Context(), Template{Name: "Hello", Text: "Hi"}); err != nil {
		t.Fatal(err)
	}
	before := map[string]string{}
	for _, table := range ownTables {
		before[table] = dump(t, b.Service, table, box.ID)
	}

	// The answer to the first question gets lost: the mailbox is still here, and there it does nothing.
	w.set(false, "HoldBoxes")
	if err = b.MoveThere(t.Context(), box.ID); !errors.Is(err, ErrOffline) {
		t.Fatalf("lost: %v", err)
	}
	b.known.quiet = time.Time{}
	if len(own(t, b.Service)) != 2 || len(own(t, there)) != 0 || len(there.mustOutbox(t)) != 0 || len(b.Service.mustOutbox(t)) != 1 {
		t.Fatal("half a move left something in two places")
	}
	// The last word gets lost before it arrives: it is gone here, and waits there.
	w.set(false, "")
	if err = b.Release(t.Context(), box.ID, deaf{&taker{b, "cloud"}}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(own(t, b.Service), []string{stays.ID}) || len(own(t, there)) != 0 || len(b.Service.mustOutbox(t)) != 0 {
		t.Fatal("it works in two places, or in none without waiting")
	}
	b.finishMoves(t.Context())
	b.finishMoves(t.Context()) // twice is harmless
	if !slices.Equal(own(t, there), []string{box.ID}) {
		t.Fatalf("there: %v", own(t, there))
	}
	var left int
	if _ = b.db.r.QueryRow(`SELECT (SELECT COUNT(*) FROM departed) + (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM signatures)`).Scan(&left); left != 0 {
		t.Errorf("%d lines stayed here", left)
	}
	if _ = there.db.r.QueryRow(`SELECT COUNT(*) FROM arriving`).Scan(&left); left != 0 {
		t.Error("the password is still in what arrived")
	}
	for _, table := range ownTables {
		if got := dump(t, there, table, box.ID); got != before[table] {
			t.Errorf("%s: %s, was %s", table, got, before[table])
		}
	}
	at, err := there.db.mailbox(t.Context(), box.ID)
	if err != nil {
		t.Fatal(err)
	}
	if secret, err := there.secrets.Get(box.ID, at.SecretIn); err != nil || secret != password {
		t.Errorf("the password did not come along: %v", err)
	}
	if _, err = b.secrets.Get(box.ID, box.SecretIn); err == nil {
		t.Error("the password stayed on the computer")
	}

	// The app shows both as one.
	b.known.at = time.Time{}
	list, err := b.Mailboxes(t.Context())
	if err != nil || len(list) != 2 {
		t.Fatalf("%+v %v", list, err)
	}
	for _, m := range list {
		if m.InCloud != (m.ID == box.ID) {
			t.Errorf("%s in the cloud: %v", m.Email, m.InCloud)
		}
	}
	if out, err := b.Outbox(t.Context()); err != nil || len(out) != 1 || out[0].ID != planned.ID || out[0].Files[0].Size != 7 {
		t.Errorf("outbox: %+v %v", out, err)
	}
	rules, err := b.Rules(t.Context())
	if err != nil || len(rules) != 2 || rules[0].ID != mine.ID || rules[1].ID != all.ID {
		t.Errorf("rules: %+v %v", rules, err)
	}
	if templates, err := b.Templates(t.Context()); err != nil || len(templates) != 1 {
		t.Errorf("templates: %+v %v", templates, err)
	}
	if s, err := b.Signature(t.Context(), box.ID); err != nil || s.Text != "Regards" {
		t.Errorf("signature: %+v %v", s, err)
	}
	// A rule for all mailboxes stays one rule in both places.
	all.Name = "Everything"
	if _, err = b.SaveRule(t.Context(), *all); err != nil {
		t.Fatal(err)
	}
	for _, s := range []*Service{b.Service, there} {
		if r, err := s.Rule(t.Context(), all.ID); err != nil || r.Name != "Everything" {
			t.Errorf("%+v %v", r, err)
		}
	}
	if err = b.RemoveRule(t.Context(), all.ID); err != nil {
		t.Fatal(err)
	}
	if rules, _ = b.Rules(t.Context()); len(rules) != 1 {
		t.Errorf("rules: %+v", rules)
	}
	// The same mailbox cannot be added here again.
	if _, err = b.Add(t.Context(), New{Provider: ProviderIMAP, Email: box.Email, Password: password, IMAP: box.IMAP, SMTP: box.SMTP}); !errors.Is(err, ErrDuplicate) {
		t.Errorf("again: %v", err)
	}
	if err = b.CancelPlanned(t.Context(), planned.ID, false); err != nil || len(there.mustOutbox(t)) != 0 {
		t.Errorf("cancel: %v", err)
	}
	if err = b.Remove(t.Context(), box.ID); err != nil || len(own(t, there)) != 0 {
		t.Errorf("remove: %v", err)
	}
}

// deaf never gets the last word through.
type deaf struct{ *taker }

func (deaf) Start(context.Context, string) error { return ErrUnreached }

func TestMailboxesWithOneSignInMoveTogether(t *testing.T) {
	b, there, _ := bothOf(t)
	owner := silent(t, b.Service, "ms-me@example.com", "")
	shared := silent(t, b.Service, "ms-info@example.com", owner.ID)
	if err := b.MoveThere(t.Context(), shared.ID); err != nil {
		t.Fatal(err)
	}
	want := []string{owner.ID, shared.ID}
	slices.Sort(want)
	if got := own(t, there); !slices.Equal(got, want) || len(own(t, b.Service)) != 0 {
		t.Errorf("there: %v", got)
	}
	if m, err := there.db.mailbox(t.Context(), shared.ID); err != nil || m.SessionOf != owner.ID {
		t.Errorf("%+v %v", m, err)
	}
}

func TestSomeMailboxesStayOnTheComputer(t *testing.T) {
	b, there, w := bothOf(t)
	inside := silent(t, b.Service, "bridge@example.com", "")
	if _, err := b.db.w.Exec(`UPDATE mailboxes SET imap = ?, smtp = ? WHERE id = ?`, serverJSON(&Server{"127.0.0.1", 1143, SecurityTLS}), serverJSON(&Server{"127.0.0.1", 1025, SecurityTLS}), inside.ID); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{inside.ID, webBox(t, b.Service)} {
		if err := b.MoveThere(t.Context(), id); err == nil || errors.Is(err, ErrOffline) {
			t.Errorf("%s: %v", id, err)
		}
	}
	// What the server cannot sign in to stays as well.
	refused := silent(t, b.Service, "refused@example.com", "")
	checkMoved = func(context.Context, *Mailbox, string) error { return ErrPassword }
	if err := b.MoveThere(t.Context(), refused.ID); !errors.Is(err, ErrPassword) {
		t.Errorf("refused: %v", err)
	}
	if len(own(t, b.Service)) != 3 || len(own(t, there)) != 0 || slices.Contains(w.asked, "StartBoxes") {
		t.Error("something moved")
	}
}

func TestWhatCanBeAsked(t *testing.T) {
	b, there, _ := bothOf(t)
	for _, method := range []string{"Close", "Answer", "Release", "FinishMoves", "SetMicrosoftApp", "Nothing", ""} {
		if _, err := there.Answer(t.Context(), Ask{Method: method}); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s: %v", method, err)
		}
	}
	if _, err := b.Answer(t.Context(), Ask{Method: "Mailboxes"}); !errors.Is(err, ErrNotFound) {
		t.Errorf("a computer answers: %v", err)
	}
	if _, err := there.Answer(t.Context(), Ask{Method: "Mark", Args: []json.RawMessage{[]byte(`1`)}}); err == nil {
		t.Error("arguments that do not fit are taken")
	}
	for method := range asked {
		if !hasMethod(there, method) {
			t.Errorf("%s does not exist", method)
		}
	}
}

func TestMailOfBothPlaces(t *testing.T) {
	near, far := startProvider(t, modern...), startProvider(t, modern...)
	b, there, w := bothOf(t)
	for i, at := range []time.Duration{5, 3, 1} {
		near.deliverAt(t, "INBOX", datedMail("Near", i, at), time.Now().Add(-at*time.Hour))
		far.deliverAt(t, "INBOX", datedMail("Far", i, at+1), time.Now().Add(-(at+1)*time.Hour))
	}
	home := near.add(t, b.Service)
	cloud := far.add(t, there)
	eventually(t, "all mail", func() bool { return len(b.Service.mustList(t, Query{})) == 3 && len(there.mustList(t, Query{})) == 3 })

	// Pages go on where they stopped, over both.
	var got []string
	q := Query{Limit: 2}
	for range 4 {
		page, err := b.List(t.Context(), q)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range page.Messages {
			got = append(got, m.Subject)
			q.Before, q.BeforeID = m.Date, m.ID
		}
		if !page.More {
			break
		}
	}
	if want := "Near 2,Far 2,Near 1,Far 1,Near 0,Far 0"; strings.Join(got, ",") != want {
		t.Errorf("pages: %v", got)
	}
	theirs := there.mustList(t, Query{})[0]
	m, err := b.Get(t.Context(), theirs.ID)
	if err != nil || !strings.Contains(m.Text, "text") || m.messageID == "" {
		t.Fatalf("%+v %v", m, err)
	}
	yes := true
	if err = b.Mark(t.Context(), []string{theirs.ID, b.Service.mustList(t, Query{})[0].ID}, nil, &yes); err != nil {
		t.Fatal(err)
	}
	if page, _ := b.List(t.Context(), Query{Starred: true}); len(page.Messages) != 2 {
		t.Errorf("starred: %+v", page.Messages)
	}

	// An agent only reaches what is shared with it, also there.
	limited := Within(t.Context(), []string{home.ID})
	if _, err = b.Get(limited, theirs.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("an agent read it: %v", err)
	}
	if list, _ := b.Mailboxes(limited); len(list) != 1 || list[0].ID != home.ID {
		t.Errorf("an agent sees %+v", list)
	}
	if page, _ := b.List(limited, Query{}); len(page.Messages) != 3 {
		t.Errorf("an agent lists %d", len(page.Messages))
	}

	// An answer from the mailbox here to a mail there keeps the conversation.
	if err = b.Send(t.Context(), Outgoing{MailboxID: home.ID, To: []Address{{Email: "ann@example.com"}}, Subject: "Re", Text: "x", ReplyTo: theirs.ID}); err != nil {
		t.Fatal(err)
	}
	near.mu.Lock()
	raw := string(near.sent[0])
	near.mu.Unlock()
	if !strings.Contains(raw, "In-Reply-To: "+m.messageID) && !strings.Contains(raw, "In-Reply-To: <"+m.messageID+">") {
		t.Errorf("sent: %s", raw)
	}
	if err = b.Send(t.Context(), Outgoing{MailboxID: cloud.ID, To: []Address{{Email: "ann@example.com"}}, Subject: "From there", Text: "x"}); err != nil || far.sentCount() != 1 {
		t.Fatalf("send there: %v", err)
	}

	// Planned mail goes along when it gets another mailbox.
	p, err := b.Schedule(t.Context(), Outgoing{MailboxID: home.ID, To: []Address{{Email: "ann@example.com"}}, Subject: "Plan", Text: "x", Files: []OutputFile{{"a.txt", "text/plain", []byte("one")}}}, inAn(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	change := p.Mail
	change.MailboxID = cloud.ID
	if p, err = b.ChangePlanned(t.Context(), p.ID, PlannedPatch{Mail: &change, Rev: p.Rev}); err != nil || len(p.Files) != 1 {
		t.Fatalf("%+v %v", p, err)
	}
	if len(b.Service.mustOutbox(t)) != 0 || len(there.mustOutbox(t)) != 1 {
		t.Error("the plan is in the wrong place")
	}

	// A lost answer is not a mail that did not go out.
	w.set(false, "Send")
	if err = b.Send(t.Context(), Outgoing{MailboxID: cloud.ID, To: []Address{{Email: "ann@example.com"}}, Subject: "Lost", Text: "x"}); !MaybeSent(err) || far.sentCount() != 2 {
		t.Errorf("lost: %v", err)
	}
	b.known.quiet = time.Time{}

	// Without a connection the mail here goes on, and the mailbox there says that it is offline.
	w.set(true, "")
	if page, err := b.List(t.Context(), Query{}); err != nil || len(page.Messages) != 3 {
		t.Errorf("offline: %v", err)
	}
	if err = b.Send(t.Context(), Outgoing{MailboxID: cloud.ID, To: []Address{{Email: "ann@example.com"}}, Subject: "No", Text: "x"}); MaybeSent(err) || !errors.Is(err, ErrOffline) {
		t.Errorf("offline: %v", err)
	}
	if box, err := b.Mailbox(t.Context(), cloud.ID); err != nil || box.State != StateOffline {
		t.Errorf("%+v %v", box, err)
	}
	if _, err = b.List(t.Context(), Query{MailboxID: cloud.ID}); !errors.Is(err, ErrOffline) {
		t.Errorf("a list of only that mailbox: %v", err)
	}
	// It is remembered which mailboxes are there, also when the app starts without a connection.
	again := NewBoth(b.Service, w)
	if list, _ := again.Mailboxes(t.Context()); len(list) != 2 {
		t.Errorf("after a restart: %+v", list)
	}
}

func datedMail(name string, i int, ago time.Duration) string {
	subject := name + " " + string(rune('0'+i))
	return strings.Replace(plainMail("ann@example.com", subject, "text"), "Mon, 02 Mar 2026 10:00:00 +0100", time.Now().Add(-ago*time.Hour).Format(time.RFC1123Z), 1)
}

func TestAFileOfMailThereIsFoundByItsName(t *testing.T) {
	near, far := startProvider(t, modern...), startProvider(t, modern...)
	b, there, _ := bothOf(t)
	far.deliver(t, "INBOX", fancy)
	far.deliver(t, "Trash", fancy)
	home := near.add(t, b.Service)
	far.add(t, there)
	for _, role := range []string{RoleInbox, RoleTrash} {
		if err := there.Refresh(t.Context(), Query{Role: role}); err != nil {
			t.Fatal(err)
		}
		eventually(t, "the mail in "+role, func() bool { return len(there.mustList(t, Query{Role: role})) == 1 })
		id := there.mustList(t, Query{Role: role})[0].ID
		for _, name := range []string{"menu.pdf", "MENU.PDF", ""} {
			message, part, err := b.FileNamed(t.Context(), id, name)
			if err != nil || message != id || part != "2" {
				t.Errorf("%s, %q: %q %q %v", role, name, message, part, err)
				continue
			}
			if a, raw, err := b.File(t.Context(), message, part); err != nil || a.Name != "menu.pdf" || string(raw) != "Hello PDF" {
				t.Errorf("%s, %q: %+v %q %v", role, name, a, raw, err)
			}
		}
		var wrong *Invalid
		if _, _, err := b.FileNamed(t.Context(), id, "other.pdf"); !errors.As(err, &wrong) {
			t.Errorf("%s, a name that is not there: %v", role, err)
		}
		// An agent only reaches what is shared with it.
		if _, _, err := b.FileNamed(Within(t.Context(), []string{home.ID}), id, "menu.pdf"); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s, an agent found it: %v", role, err)
		}
	}
}

func TestMailOnAServerIsSealed(t *testing.T) {
	v, err := atrest.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	s, err := Open(t.Context(), Options{Log: zerolog.Nop(), Hub: events.NewHub(), Dir: dir, Server: true, Vault: v})
	onServer.Store(false)
	if err != nil {
		t.Fatal(err)
	}
	silent(t, s, "sealed@example.com", "")
	_ = s.Close()
	for _, text := range []string{"sealed@example.com", password, "CREATE TABLE"} {
		if name := fileWith(t, dir, text); name != "" {
			t.Errorf("%s has %q in it", name, text)
		}
	}
}

func hasMethod(s *Service, name string) bool {
	return reflect.ValueOf(s).MethodByName(name).IsValid()
}

func fileWith(t *testing.T, dir, text string) string {
	t.Helper()
	list, err := os.ReadDir(dir)
	if err != nil || len(list) == 0 {
		t.Fatal(err)
	}
	for _, f := range list {
		if raw, err := os.ReadFile(filepath.Join(dir, f.Name())); err == nil && strings.Contains(string(raw), text) {
			return f.Name()
		}
	}
	return ""
}

func TestANewMailboxGoesThereAtOnce(t *testing.T) {
	f, p := startMicrosoft(t), startProvider(t, modern...)
	b, there, w := bothOf(t)
	withClient(t, b.Service)
	eventually(t, "that it can", func() bool { return b.CanMoveThere(t.Context()) })

	// A server on this computer cannot go, and the mailbox works here.
	n := New{Provider: ProviderIMAP, Email: "own@example.com", Username: me, Password: password, IMAP: p.in, SMTP: p.out, Cloud: true}
	m, err := b.Add(t.Context(), n)
	if err != nil || m.InCloud || m.Stays == "" || len(own(t, b.Service)) != 1 {
		t.Fatalf("%+v %v", m, err)
	}
	t.Cleanup(func() { b.stopWorker(m.ID) })

	// The same after a sign-in at Microsoft, which is on this computer in a test.
	in, err := b.StartSignIn(t.Context(), SignInAsk{Email: "new@example.com", Cloud: true})
	if err != nil {
		t.Fatal(err)
	}
	f.browser(in, nil)
	if in, err = b.SignInState(in.ID); err != nil || in.State != SignInDone || in.Mailbox.Stays == "" {
		t.Fatalf("%+v %v", in, err)
	}
	t.Cleanup(func() { b.stopWorker(in.Mailbox.ID) })

	// Without an answer it goes on working here, and it is not there.
	box := silent(t, b.Service, "third@example.com", "")
	w.set(false, "HoldBoxes")
	if now := b.settle(t.Context(), &box); now.InCloud || now.Stays == "" || !slices.Contains(own(t, b.Service), box.ID) || len(own(t, there)) != 0 {
		t.Fatalf("%+v", now)
	}
	b.mu.Lock()
	b.known.quiet = time.Time{}
	b.mu.Unlock()
	if now := b.settle(t.Context(), &box); !now.InCloud || now.Stays != "" || slices.Contains(own(t, b.Service), box.ID) || !slices.Equal(own(t, there), []string{box.ID}) {
		t.Fatalf("%+v", now)
	}
	if _, err = b.Add(t.Context(), New{Provider: ProviderIMAP, Email: box.Email, IMAP: box.IMAP, SMTP: box.SMTP, Password: password, Cloud: true}); !errors.Is(err, ErrDuplicate) {
		t.Errorf("twice: %v", err)
	}
}
