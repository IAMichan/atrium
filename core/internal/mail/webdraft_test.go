package mail

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

// draftApp is the page of a web mailbox with a mail in the inbox, a draft that answers it and other drafts.
type draftApp struct {
	mu     sync.Mutex
	jobs   []Job
	drafts []WebRow
	sent   []WebRow
	fails  string
	maybe  bool
	wait   chan struct{} // a send waits for it
}

func (a *draftApp) serve(s *Service) {
	s.jobs.publish = func(j Job) { go a.answer(s, j) }
}

func (a *draftApp) answer(s *Service, j Job) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.jobs = append(a.jobs, j)
	who := func(email string) []any { return []any{map[string]any{"name": "", "email": email}} }
	data, problem := map[string]any{}, ""
	switch {
	case j.Action == JobFolders:
		data["folders"] = []WebFolder{{Key: "Drafts", Name: "Drafts", Role: RoleDrafts}, {Key: "Sent", Name: "Sent", Role: RoleSent}}
	case j.Action == JobList:
		rows := a.drafts
		if j.Path == "Sent" {
			rows = a.sent
		}
		data = map[string]any{"messages": rows, "complete": true}
	case j.Action == JobRead && j.Draft:
		data["parts"] = []any{map[string]any{"id": j.Key, "from": map[string]any{}, "to": who("noor@halden.example"), "bcc": who("piet@halden.example"),
			"version": strings.Repeat("a", 64), "subject": "Re: Stand", "text": "My answer", "draft": true, "date": talkTime}}
	case j.Action == JobRead:
		data["parts"] = []any{map[string]any{"id": "one", "from": map[string]any{"email": "noor@halden.example"}, "to": who("a@org.example"), "subject": "Stand", "text": "Can we?", "date": talkTime}}
	case j.Action == JobSend:
		if a.wait != nil {
			a.mu.Unlock()
			<-a.wait
			a.mu.Lock()
		}
		if problem = a.fails; problem == "" {
			for i, r := range a.drafts {
				if r.Key == j.Key {
					a.sent, a.drafts = append(a.sent, r), append(append([]WebRow{}, a.drafts[:i]...), a.drafts[i+1:]...)
					break
				}
			}
		}
		data["done"] = true
	}
	raw, _ := json.Marshal(data)
	_ = s.jobs.Finish(j.ID, raw, problem, problem != "" && a.maybe)
}

func (a *draftApp) set(fails string, maybe bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.fails, a.maybe, a.jobs = fails, maybe, nil
}

func (a *draftApp) sends() (out []Job) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, j := range a.jobs {
		if j.Action == JobSend {
			out = append(out, j)
		}
	}
	return out
}

func withDrafts(t *testing.T) (s *Service, box string, app *draftApp) {
	t.Helper()
	s = open(t, t.TempDir())
	box = webBox(t, s)
	row := func(key, subject string, n int64) WebRow {
		return WebRow{Key: key, From: "Org", Subject: subject, Snippet: "Start", Date: talkTime - n*60_000}
	}
	app = &draftApp{drafts: []WebRow{row("talk", "Re: Stand", 1), row("other", "Plan", 2), row("last", "Idea", 3)}, sent: []WebRow{row("old", "Before", 9)}}
	app.serve(s)
	if err := s.PutWeb(t.Context(), box, WebPage{Messages: []WebRow{{Key: "talk", From: "Noor", Subject: "Stand", Date: talkTime, Unread: true}}}); err != nil {
		t.Fatal(err)
	}
	at := &archiveState{}
	for more := true; more; {
		var err error
		if more, err = s.archiveStep(t.Context(), box, at); err != nil {
			t.Fatal(err)
		}
	}
	app.set("", false)
	return s, box, app
}

func TestDraftsOfAWebMailboxAreOnTheirOwn(t *testing.T) {
	s, box, app := withDrafts(t)
	ctx := t.Context()
	drafts := s.mustList(t, Query{Role: RoleDrafts})
	if subjectsOf(drafts) != "Re: Stand,Plan,Idea" {
		t.Fatalf("drafts: %s", subjectsOf(drafts))
	}
	for i, key := range []string{"talk", "other", "last"} {
		if drafts[i].ID != webDraftID(box, key) || !isWebDraft(drafts[i].ID) {
			t.Errorf("id of %s: %s", key, drafts[i].ID)
		}
	}
	inbox := s.mustList(t, Query{})
	if len(inbox) != 1 || inbox[0].ID != WebID(box, "talk") {
		t.Errorf("inbox: %+v", inbox)
	}
	// The next part of the list goes on after the id of a draft.
	next := s.mustList(t, Query{Role: RoleDrafts, Before: drafts[0].Date, BeforeID: drafts[0].ID})
	if subjectsOf(next) != "Plan,Idea" {
		t.Errorf("after the first: %s", subjectsOf(next))
	}
	// A search finds the conversation, unless only the draft is there.
	for text, want := range map[string]string{"stand": WebID(box, "talk"), "plan": webDraftID(box, "other")} {
		found := s.mustList(t, Query{Text: text})
		if len(found) != 1 || found[0].ID != want {
			t.Errorf("%s: %+v", text, found)
		}
	}

	draft, err := s.Get(ctx, drafts[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if draft.ID != drafts[0].ID || draft.Text != "My answer" || draft.Version != strings.Repeat("a", 64) || draft.From.Email != "a@org.example" ||
		len(draft.To) != 1 || draft.To[0].Email != "noor@halden.example" || len(draft.Bcc) != 1 {
		t.Errorf("draft: %+v", draft)
	}
	app.mu.Lock()
	j := app.jobs[len(app.jobs)-1]
	app.mu.Unlock()
	if !j.Draft || !j.Whole || j.Key != "talk" || j.Near == nil || j.Near.Folder != RoleDrafts {
		t.Errorf("job: %+v", j)
	}
	mail, err := s.Get(ctx, inbox[0].ID)
	if err != nil || mail.Text != "Can we?" || mail.Version != "" {
		t.Errorf("the mail that it answers: %v %+v", err, mail)
	}
	if !s.WebKept(ctx, drafts[0].ID) || !s.WebKept(ctx, inbox[0].ID) {
		t.Error("one of them is not kept")
	}
}

func TestSendingADraftOfAWebMailbox(t *testing.T) {
	s, box, app := withDrafts(t)
	ctx := t.Context()
	id, version := webDraftID(box, "talk"), strings.Repeat("a", 64)
	drafts := func() string { t.Helper(); return subjectsOf(s.mustList(t, Query{Role: RoleDrafts})) }
	all := drafts()

	// Not a draft, not read, and a page that has no form for it: no job at all.
	gmail, err := s.Add(ctx, New{Provider: ProviderGmailWeb, Email: "g@org.example", Name: "G"})
	if err != nil {
		t.Fatal(err)
	}
	for what, in := range map[string][2]string{
		"the conversation": {WebID(box, "talk"), version}, "not read": {id, ""}, "Gmail": {webDraftID(gmail.ID, "k"), version}, "no mailbox": {webDraftID("none", "k"), version},
	} {
		if err = s.SendWebDraft(ctx, in[0], in[1]); err == nil || MaybeSent(err) {
			t.Errorf("%s: %v", what, err)
		}
	}
	if n := len(app.sends()); n != 0 {
		t.Errorf("%d jobs", n)
	}

	// The page says no: the draft stays, and the next look is a new one.
	if _, err = s.Get(ctx, id); err != nil {
		t.Fatal(err)
	}
	app.set("This draft was changed in the meantime. Nothing was sent.", false)
	if err = s.SendWebDraft(ctx, id, version); err == nil || MaybeSent(err) || !strings.Contains(err.Error(), "Nothing was sent") {
		t.Errorf("refused: %v", err)
	}
	if drafts() != all || s.WebKept(ctx, id) {
		t.Errorf("after no: %s, kept %v", drafts(), s.WebKept(ctx, id))
	}
	app.set("It did not show that the mail was sent", true)
	if err = s.SendWebDraft(ctx, id, version); !MaybeSent(err) || drafts() != all {
		t.Errorf("not sure: %v, %s", err, drafts())
	}

	// A second press while the first is on its way does nothing.
	app.set("", false)
	app.mu.Lock()
	app.wait = make(chan struct{})
	app.mu.Unlock()
	first := make(chan error, 1)
	go func() { first <- s.SendWebDraft(ctx, id, version) }()
	for end := time.Now().Add(5 * time.Second); len(app.sends()) == 0 && time.Now().Before(end); {
		time.Sleep(time.Millisecond)
	}
	var d *doubt
	if err = s.SendWebDraft(ctx, id, version); !errors.As(err, &d) {
		t.Errorf("twice: %v", err)
	}
	close(app.wait)
	if err = <-first; err != nil {
		t.Fatal(err)
	}
	seen := app.sends()
	if len(seen) != 1 {
		t.Fatalf("%d sends", len(seen))
	}
	if j := seen[0]; j.Key != "talk" || !j.Draft || j.Version != version || j.Near == nil || j.Near.Folder != RoleDrafts || j.Mail != nil {
		t.Errorf("job: %+v", j)
	}
	if got := drafts(); got != "Plan,Idea" {
		t.Errorf("drafts: %s", got)
	}
	if inbox := s.mustList(t, Query{}); len(inbox) != 1 || inbox[0].Subject != "Stand" {
		t.Errorf("inbox: %+v", inbox)
	}
	// The sent mail is read again.
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		got := subjectsOf(s.mustList(t, Query{Role: RoleSent}))
		if got == "Re: Stand,Before" {
			break
		}
		if time.Now().After(end) {
			t.Fatalf("sent: %s", got)
		}
	}
}

func TestSentIsReadAfterTheDraftWent(t *testing.T) {
	s, box, _ := withDrafts(t)
	ctx := t.Context()
	id := webDraftID(box, "talk")
	// Somebody was already reading the sent mail, and saw it as it was before.
	before := make(chan struct{})
	s.talks.reading.DoChan("folder "+box+" Sent", func() (any, error) {
		<-before
		return nil, nil
	})
	if err := s.SendWebDraft(ctx, id, strings.Repeat("a", 64)); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond) // the look after the send now waits for that one
	close(before)
	eventually(t, "the sent mail", func() bool {
		return subjectsOf(s.mustList(t, Query{Role: RoleSent})) == "Re: Stand,Before"
	})
}
