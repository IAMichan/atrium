package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/api"
	"github.com/IAMichan/atrium/core/internal/calendar"
	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/mail"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// serveBrowsers is an always-on Atrium with chats, mail and calendars. The browser is in the header.
func serveBrowsers(t *testing.T) (*httptest.Server, *api.Server) {
	t.Helper()
	hub := events.NewHub()
	m, err := mail.Open(t.Context(), mail.Options{Log: zerolog.Nop(), Hub: hub, Dir: t.TempDir(), Demo: true, Rich: true})
	if err != nil {
		t.Fatal(err)
	}
	if err = m.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	c, err := calendar.Open(t.Context(), calendar.Options{Log: zerolog.Nop(), Hub: hub, Dir: t.TempDir(), Demo: true, Server: true})
	if err != nil {
		t.Fatal(err)
	}
	if err = c.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	srv := newDemo(t, nil, func(o *api.Options) { o.Hub, o.Mail, o.Calendar, o.AlwaysOn = hub, m, c, true })
	remote := srv.Remote()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := webaccess.WithVisitor(r.Context(), r.Header.Get("X-Browser"))
		if r.Header.Get("X-Browser") == "laptop" {
			ctx = webaccess.WithComputer(ctx)
		}
		remote.ServeHTTP(w, r.WithContext(ctx))
	}))
	t.Cleanup(func() { ts.Close(); _ = m.Close(); _ = c.Close() })
	return ts, srv
}

func asBrowser(t *testing.T, ts *httptest.Server, session, method, path string, body any) (int, string) {
	t.Helper()
	var in strings.Builder
	if body != nil {
		_ = json.NewEncoder(&in).Encode(body)
	}
	r, _ := http.NewRequestWithContext(t.Context(), method, ts.URL+path, strings.NewReader(in.String()))
	r.Header.Set("X-Browser", session)
	r.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	var out strings.Builder
	buf := make([]byte, 32<<10)
	for {
		n, err := res.Body.Read(buf)
		out.Write(buf[:n])
		if err != nil {
			return res.StatusCode, out.String()
		}
	}
}

func read[T any](t *testing.T, ts *httptest.Server, path string) (out T) {
	t.Helper()
	code, raw := asBrowser(t, ts, "other", "GET", path, nil)
	if code != 200 || json.Unmarshal([]byte(raw), &out) != nil {
		t.Fatalf("%s: %d %.200s", path, code, raw)
	}
	return out
}

func TestABrowserGetsNothingOfWhatIsLeftOut(t *testing.T) {
	t.Parallel()
	ts, srv := serveBrowsers(t)
	type chatPage struct{ Chats []model.Chat }
	accounts := read[[]model.Account](t, ts, "/v1/accounts")
	var account string
	var chats []model.Chat
	for _, a := range accounts { // the one with the most
		if list := read[chatPage](t, ts, "/v1/chats?filter=all&account_id="+a.ID).Chats; len(list) > len(chats) {
			account, chats = a.ID, list
		}
	}
	const box = "mdemo-home"
	calendars := read[calendar.Overview](t, ts, "/v1/calendar")
	if len(accounts) < 2 || len(chats) == 0 || len(calendars.Accounts) == 0 {
		t.Fatalf("%d accounts, %d chats, %d calendars", len(accounts), len(chats), len(calendars.Accounts))
	}
	agenda := calendars.Accounts[0].ID

	secret := []string{account, box, agenda} // what may be nowhere
	var messages, contacts, mails, appointments []string
	for _, c := range chats {
		secret = append(secret, c.ID)
		for _, m := range read[struct{ Messages []model.Message }](t, ts, "/v1/messages?chat_ids="+c.ID).Messages {
			messages = append(messages, m.ID)
		}
	}
	for _, c := range read[[]model.Contact](t, ts, "/v1/contacts") {
		if len(c.Identities) > 0 && !slices.ContainsFunc(c.Identities, func(i model.Identity) bool { return i.AccountID != account }) {
			contacts = append(contacts, c.ID)
		}
	}
	for _, m := range read[mailPage](t, ts, "/v1/mail/messages?mailbox="+box).Messages {
		mails = append(mails, m.ID)
	}
	span := "from=" + unixMs(time.Now().AddDate(0, 0, -14)) + "&to=" + unixMs(time.Now().AddDate(0, 0, 60))
	for _, c := range calendars.Calendars {
		if c.AccountID == agenda {
			secret = append(secret, c.ID)
		}
	}
	for _, e := range read[[]calendar.Event](t, ts, "/v1/calendar/events?"+span) {
		if slices.Contains(secret, e.CalendarID) {
			appointments = append(appointments, e.ID)
		}
	}
	if len(messages) == 0 || len(mails) == 0 || len(appointments) == 0 {
		t.Fatalf("%d messages, %d mails, %d events", len(messages), len(mails), len(appointments))
	}
	secret = slices.Concat(secret, messages, contacts, mails)

	if code, out := asBrowser(t, ts, "phone", "PUT", "/v1/web/hidden", map[string]any{"ids": []string{account, box, agenda}}); code != 204 {
		t.Fatalf("%d %s", code, out)
	}
	queries := map[string][]string{
		"/v1/chats": {"", "?filter=all", "?account_id=" + account}, "/v1/messages": {"?chat_ids=" + chats[0].ID},
		"/v1/search": {"?q=the", "?q=a", "?q=from:me", "?q=has:photo", "?q=the&chat_ids=" + chats[0].ID}, "/v1/shared": {"?kind=media", "?kind=links", "?kind=files"},
		"/v1/stats/chats": {"?chat_id=" + chats[0].ID}, "/v1/style": {"", "?about=hello", "?chat_id=" + chats[0].ID},
		"/v1/mail/messages": {"", "?q=the", "?mailbox=" + box, "?role=sent"}, "/v1/mail/people": {"", "?q=a"}, "/v1/mail/files": {"", "?q=a"},
		"/v1/calendar/events": {"?" + span}, "/v1/calendar/search": {"?q=a"},
	}
	ids := map[string][]string{"accounts": {account}, "chats": {chats[0].ID}, "messages": messages[:1], "contacts": contacts, "scheduled": nil, "calls": nil, "media": nil}
	for _, path := range api.OpenReads() {
		if strings.HasPrefix(path, "/v1/sync/") || strings.HasPrefix(path, "/v1/push") || strings.HasPrefix(path, "/v1/stats/years") {
			continue // there is no account here, and the years are a sum
		}
		parts := strings.Split(path, "/")
		paths := []string{}
		if !strings.Contains(path, "{") {
			for _, q := range append(queries[path], "") {
				paths = append(paths, path+q)
			}
		} else {
			list := ids[parts[2]]
			switch {
			case strings.HasPrefix(path, "/v1/mail/messages/"):
				list = mails[:1]
			case strings.HasPrefix(path, "/v1/mail/mailboxes/"):
				list = []string{box}
			case strings.HasPrefix(path, "/v1/calendar/events/"):
				list = appointments[:1]
			case strings.HasPrefix(path, "/v1/calendar/accounts/"):
				list = []string{agenda}
			}
			for _, id := range list {
				paths = append(paths, strings.NewReplacer("{id}", url.PathEscape(id), "{part}", "1").Replace(path))
			}
		}
		for _, p := range paths {
			code, out := asBrowser(t, ts, "phone", "GET", p, nil)
			if strings.Contains(path, "{") && (code < 400 || code >= 500) {
				t.Errorf("%s gives %d", p, code)
			}
			for _, id := range secret {
				if strings.Contains(out, `"`+id+`"`) && code < 400 {
					t.Errorf("%s has %s in it: %.200s", p, id, out)
					break
				}
			}
		}
	}

	// Nor can it be changed or used.
	open := read[chatPage](t, ts, "/v1/chats?filter=all").Chats
	at := slices.IndexFunc(open, func(c model.Chat) bool { return c.AccountID != account })
	other := read[struct{ Messages []model.Message }](t, ts, "/v1/messages?chat_ids="+open[at].ID).Messages[0].ID
	for _, c := range []struct {
		method, path string
		body         any
	}{
		// An encoded slash is part of the id, not of the path.
		{"POST", "/v1/mail/mailboxes/" + strings.Replace(box, "m", "%6D", 1) + "/warm", nil},
		{"GET", "/v1/messages/" + messages[0] + "/%2F..", nil},
		{"POST", "/v1/chats/" + chats[0].ID + "/messages", map[string]any{"text": "x", "client_txn_id": "a"}},
		{"POST", "/v1/chats/" + chats[0].ID + "/read", nil},
		{"PATCH", "/v1/chats", map[string]any{"ids": []string{open[at].ID, chats[0].ID}, "patch": map[string]any{"pinned": true}}},
		{"POST", "/v1/messages/" + other + "/forward", map[string]any{"chat_id": chats[0].ID, "client_txn_id": "b"}},
		{"POST", "/v1/messages/" + messages[0] + "/forward", map[string]any{"chat_id": open[at].ID, "client_txn_id": "c"}},
		{"DELETE", "/v1/messages/" + messages[0], nil},
		{"PUT", "/v1/reminders/r1", map[string]any{"chat_id": chats[0].ID, "at": time.Now().Add(time.Hour).UnixMilli()}},
		{"PATCH", "/v1/accounts/" + account, map[string]any{"name": "x"}},
		{"DELETE", "/v1/accounts/" + account, nil},
		{"POST", "/v1/mail/mailboxes/" + box + "/warm", nil},
		{"POST", "/v1/mail/mark", map[string]any{"ids": mails[:1], "unread": true}},
		{"POST", "/v1/mail/send", map[string]any{"mailbox_id": box, "to": []map[string]string{{"email": "a@example.com"}}, "subject": "x", "text": "x"}},
		{"DELETE", "/v1/calendar/accounts/" + agenda, nil},
		{"DELETE", "/v1/calendar/events/" + url.PathEscape(appointments[0]), nil},
	} {
		if code, out := asBrowser(t, ts, "phone", c.method, c.path, c.body); code < 400 || code >= 500 {
			t.Errorf("%s %s: %d %.200s", c.method, c.path, code, out)
		}
	}

	// It hears nothing of it.
	for _, e := range []struct {
		typ  string
		data any
		want bool
	}{
		{"chat.updated", chats[0], false}, {"chat.updated", open[at], true},
		{"message.upserted", model.Message{ID: "new", ChatID: chats[0].ID, AccountID: account}, false},
		{"typed.updated", map[string]string{"chat_id": chats[0].ID}, false},
		{"mail.new", map[string]any{"mailbox_id": box}, false}, {"mail.new", map[string]any{"mailbox_id": "mdemo-work"}, true},
		{"mail.mailbox", mail.Mailbox{ID: box}, false},
		{"web.limit", map[string]string{"session": "phone"}, true}, {"web.limit", map[string]string{"session": "other"}, false},
	} {
		if _, ok := srv.EventFor(t.Context(), "phone", e.typ, e.data); ok != e.want {
			t.Errorf("%s: %v", e.typ, ok)
		}
	}
	if data, ok := srv.EventFor(t.Context(), "phone", "chats.updated", map[string]any{"chats": []model.Chat{chats[0], open[at]}}); !ok || len(data.(map[string]any)["chats"].([]any)) != 1 {
		t.Errorf("chats.updated: %v %v", data, ok)
	}
	if !srv.HiddenFrom(t.Context(), "phone", account) || srv.HiddenFrom(t.Context(), "other", account) {
		t.Error("the notifications of the wrong browser stay away")
	}

	// It still knows what it left out, to take it back. Another browser has it all.
	var web struct {
		Hidden struct {
			Can       bool
			IDs       []string
			Accounts  []model.Account
			Mailboxes []mail.Mailbox
			Calendars []calendar.Account
		}
	}
	if _, out := asBrowser(t, ts, "phone", "GET", "/v1/web", nil); json.Unmarshal([]byte(out), &web) != nil || !web.Hidden.Can || len(web.Hidden.IDs) != 3 ||
		len(web.Hidden.Accounts) != 1 || len(web.Hidden.Mailboxes) != 1 || len(web.Hidden.Calendars) != 1 {
		t.Errorf("what is left out: %s", out)
	}
	if again := read[[]model.Account](t, ts, "/v1/accounts"); len(again) != len(accounts) {
		t.Errorf("the other browser has %d of %d accounts", len(again), len(accounts))
	}
	asBrowser(t, ts, "phone", "PUT", "/v1/web/hidden", map[string]any{"ids": []string{}})
	if code, _ := asBrowser(t, ts, "phone", "GET", "/v1/chats/"+chats[0].ID, nil); code != 200 {
		t.Errorf("it does not come back: %d", code)
	}
	if code, _ := asBrowser(t, ts, "", "PUT", "/v1/web/hidden", map[string]any{"ids": []string{account}}); code != 404 {
		t.Errorf("without a sign-in: %d", code)
	}
}

// Of the Cloud the app on a computer chooses what no phone or browser gets.
func TestTheCloudKeepsThingsOffBrowsers(t *testing.T) {
	t.Parallel()
	ts, srv := serveBrowsers(t)
	const box = "mdemo-home"
	accounts := read[[]model.Account](t, ts, "/v1/accounts")
	kept := map[string]any{"ids": []string{accounts[0].ID, box}}
	computer := webaccess.WithComputer(webaccess.WithVisitor(t.Context(), "laptop"))

	if code, _ := asBrowser(t, ts, "phone", "PUT", "/v1/web/kept", kept); code != http.StatusForbidden {
		t.Errorf("a browser may choose it: %d", code)
	}
	if _, out := asBrowser(t, ts, "phone", "GET", "/v1/web", nil); strings.Contains(out, `"keeps"`) {
		t.Errorf("a browser hears what it is: %s", out)
	}
	if code, out := asBrowser(t, ts, "laptop", "PUT", "/v1/web/kept", kept); code != http.StatusNoContent {
		t.Fatalf("%d %s", code, out)
	}
	for who, gets := range map[string]bool{"phone": false, "": false, "laptop": true} {
		if _, out := asBrowser(t, ts, who, "GET", "/v1/accounts", nil); strings.Contains(out, `"`+accounts[0].ID+`"`) != gets {
			t.Errorf("%q and the account: %s", who, out)
		}
		if _, out := asBrowser(t, ts, who, "GET", "/v1/mail/mailboxes", nil); strings.Contains(out, `"`+box+`"`) != gets {
			t.Errorf("%q and the mailbox: %s", who, out)
		}
	}
	if _, ok := srv.EventFor(t.Context(), "phone", "mail.mailbox", mail.Mailbox{ID: box}); ok {
		t.Error("a browser hears of the mailbox")
	}
	if _, ok := srv.EventFor(computer, "laptop", "mail.mailbox", mail.Mailbox{ID: box}); !ok {
		t.Error("the computer does not")
	}
	var web struct {
		Hidden struct{ Kept map[string]int }
		Keeps  []string
	}
	_, out := asBrowser(t, ts, "phone", "GET", "/v1/web", nil)
	if json.Unmarshal([]byte(out), &web) != nil || web.Hidden.Kept["chats"] != 1 || web.Hidden.Kept["mail"] != 1 || strings.Contains(out, accounts[0].ID) {
		t.Errorf("the phone hears %s", out)
	}
	_, out = asBrowser(t, ts, "laptop", "GET", "/v1/web", nil)
	if json.Unmarshal([]byte(out), &web) != nil || len(web.Keeps) != 2 {
		t.Errorf("the computer hears %s", out)
	}
	asBrowser(t, ts, "laptop", "PUT", "/v1/web/kept", map[string]any{"ids": []string{}})
	if again := read[[]model.Account](t, ts, "/v1/accounts"); len(again) != len(accounts) {
		t.Errorf("%d of %d accounts came back", len(again), len(accounts))
	}
}
