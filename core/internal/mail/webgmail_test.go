package mail

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"
)

// gmailApp has the lists of Gmail, one page at a time as its page shows them.
type gmailApp struct {
	lines map[string][]WebRow
	size  int // of a page
	pages int // in one go
	fail  bool
	asked []string
}

func (a *gmailApp) answer(s *Service, j Job) {
	if a.fail || j.Action != JobList {
		_ = s.jobs.Finish(j.ID, nil, "The page took too long", false)
		return
	}
	a.asked = append(a.asked, fmt.Sprint(j.Path, ":", j.Page))
	rows := a.lines[j.Path]
	from := max(j.Page, 1)
	start, end := min(len(rows), (from-1)*a.size), min(len(rows), (from-1+a.pages)*a.size)
	data := map[string]any{"messages": rows[start:end], "complete": end == len(rows)}
	if end < len(rows) {
		data["next"] = from + a.pages
	}
	raw, _ := json.Marshal(data)
	_ = s.jobs.Finish(j.ID, raw, "", false)
}

func TestArchiveOfGmailOnTheWeb(t *testing.T) {
	s := open(t, t.TempDir())
	added, err := s.Add(t.Context(), New{Provider: ProviderGmailWeb, Email: "a@gmail.example", Name: "G"})
	if err != nil {
		t.Fatal(err)
	}
	box := added.ID
	app := &gmailApp{lines: map[string][]WebRow{}, size: 2, pages: 2}
	s.jobs.publish = func(j Job) { go app.answer(s, j) }
	row := func(key, subject string, day int) WebRow {
		return WebRow{Key: key, From: "Noor <noor@halden.example>", Subject: subject, Date: time.Date(2024, 1, day, 12, 0, 0, 0, time.Local).UnixMilli()}
	}
	for i := range 9 {
		app.lines[gmailAll] = append(app.lines[gmailAll], row(fmt.Sprint("a", i), fmt.Sprint("Plan ", i), 28-i))
	}
	app.lines[gmailTrash] = []WebRow{row("t1", "Plan away", 3)}
	at := &archiveState{}
	read := func(look bool) string {
		t.Helper()
		if look {
			at.look = time.Time{}
		}
		app.asked = nil
		for i := 0; ; i++ {
			more, err := s.gmailStep(t.Context(), box, at)
			if err != nil || i > 20 {
				t.Fatal(i, err)
			}
			if !more {
				return fmt.Sprint(app.asked)
			}
		}
	}
	find := func(text string) string {
		t.Helper()
		return subjectsOf(s.mustList(t, Query{Text: text}))
	}
	index := func() Indexed {
		t.Helper()
		list, err := s.webIndex(t.Context())
		if err != nil || len(list) != 1 {
			t.Fatal(list, err)
		}
		return list[0]
	}

	// The first look reads nothing by itself. After one part the search already works, and it says so.
	if did, err := s.gmailStep(t.Context(), box, at); !did || err != nil {
		t.Fatal(did, err)
	}
	if did, err := s.gmailStep(t.Context(), box, at); !did || err != nil {
		t.Fatal(did, err)
	}
	if i := index(); i.Done || i.Ready != 4 || i.Total != 4 {
		t.Errorf("halfway: %+v", i)
	}
	if got := find("plan"); got != "Plan 0,Plan 1,Plan 2,Plan 3" {
		t.Errorf("halfway: %s", got)
	}
	if got := read(false); got != "[All mail:3 All mail:5 Trash:1]" {
		t.Errorf("the rest: %s", got)
	}
	if ok, err := s.WebArchived(t.Context(), box); !ok || err != nil || !index().Done || index().Ready != 10 {
		t.Errorf("done: %v %v %+v", ok, err, index())
	}
	list := s.mustList(t, Query{Text: "plan"})
	if got := subjectsOf(list); got != "Plan 0,Plan 1,Plan 2,Plan 3,Plan 4,Plan 5,Plan 6,Plan 7,Plan 8,Plan away" || !list[9].InTrash || list[0].InTrash {
		t.Errorf("all: %s", got)
	}
	// The names of its two lists are no words of a mail.
	if got := find("all") + find("mail") + find("trash"); got != "" {
		t.Errorf("by the name of a list: %s", got)
	}
	if there, err := s.WebInTrash(t.Context(), box, "t1"); !there || err != nil {
		t.Error("not in the trash", err)
	}
	if got := subjectsOf(s.mustList(t, Query{Role: RoleTrash})); got != "Plan away" {
		t.Errorf("the trash: %s", got)
	}

	// Later only the top.
	app.lines[gmailAll] = append([]WebRow{row("new", "Plan new", 29)}, app.lines[gmailAll]...)
	if got := read(true); got != "[All mail:0 Trash:0]" || find("new") != "Plan new" {
		t.Errorf("the top: %s", got)
	}

	// Archived mail stays in All mail and trashed mail goes along, also when only the inbox had it.
	if err = s.PutWeb(t.Context(), box, WebPage{Messages: []WebRow{row("i1", "Invoice", 30), row("i2", "Newsletter", 30)}}); err != nil {
		t.Fatal(err)
	}
	for key, action := range map[string]string{"i1": JobArchive, "i2": JobTrash, "a0": JobTrash} {
		if err = s.WebDone(t.Context(), box, key, Job{Action: action}); err != nil {
			t.Fatal(err)
		}
	}
	for text, trash := range map[string]bool{"invoice": false, "newsletter": true, "\"plan 0\"": true} {
		if got := s.mustList(t, Query{Text: text}); len(got) != 1 || got[0].InTrash != trash || got[0].From.Email != "noor@halden.example" {
			t.Errorf("%s: %+v", text, got)
		}
	}

	// After a week all of it is read again, and what went away there is gone here.
	app.lines[gmailAll] = append(app.lines[gmailAll][:3:3], app.lines[gmailAll][5:]...)
	app.lines[gmailTrash] = nil
	if _, err = s.db.w.Exec(`UPDATE web_folders SET whole_at = 1`); err != nil {
		t.Fatal(err)
	}
	if got := read(false); got != "[All mail:1 All mail:3 Trash:1]" {
		t.Errorf("a week later: %s", got)
	}
	if got := find("plan"); got != "Plan new,Plan 0,Plan 1,Plan 4,Plan 5,Plan 6,Plan 7,Plan 8" {
		t.Errorf("a week later: %s", got)
	}

	// A page that does not answer keeps what is here, and is left alone after a few times.
	if _, err = s.db.w.Exec(`UPDATE web_folders SET whole_at = 1 WHERE path = ?`, gmailAll); err != nil {
		t.Fatal(err)
	}
	app.fail = true
	for range archiveTries {
		if did, err := s.gmailStep(t.Context(), box, at); did || err == nil {
			t.Error("no problem", did, err)
		}
	}
	if did, err := s.gmailStep(t.Context(), box, at); did || err != nil || find("\"plan 8\"") != "Plan 8" {
		t.Error("tried again", did, err)
	}
}

// Its folders for an agent are those of the page, and do not take the place of what is read here.
func TestFoldersOfGmailOnTheWeb(t *testing.T) {
	s := open(t, t.TempDir())
	added, err := s.Add(t.Context(), New{Provider: ProviderGmailWeb, Email: "a@gmail.example", Name: "G"})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.PutWebFolders(t.Context(), added.ID, gmailFolders()); err != nil {
		t.Fatal(err)
	}
	s.jobs.publish = func(j Job) {
		go func() {
			_ = s.jobs.Finish(j.ID, json.RawMessage(`{"folders":[{"key":"#inbox","name":"Inbox"},{"key":"#sent","name":"Sent"},{"key":"#trash","name":"Trash"}]}`), "", false)
		}()
	}
	list, err := s.WebFolders(t.Context(), added.ID, false)
	if err != nil || len(list) != 3 {
		t.Fatal(list, err)
	}
	places, err := s.db.webPlaces(t.Context(), RoleTrash, "")
	if err != nil || len(places) != 1 || places[0].path != gmailTrash {
		t.Error(places, err)
	}
	if _, err = s.WebFolder(t.Context(), added.ID, "nothing"); err == nil || errors.Is(err, ErrNoApp) {
		t.Error(err)
	}
}
