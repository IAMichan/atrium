package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/api"
	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/handsfree"
	"github.com/IAMichan/atrium/core/internal/mail"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// rawBrowser sends a body as it is.
func rawBrowser(t *testing.T, ts *httptest.Server, session, method, path, body string) (int, string) {
	t.Helper()
	r, _ := http.NewRequestWithContext(t.Context(), method, ts.URL+path, strings.NewReader(body))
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

// What the owner keeps off browsers is not there through a back door either: by voice, in a count, or with a
// request that the check and the route read in two ways.
func TestThereIsNoWayAroundWhatIsKept(t *testing.T) {
	t.Parallel()
	hub := events.NewHub()
	m, err := mail.Open(t.Context(), mail.Options{Log: zerolog.Nop(), Hub: hub, Dir: t.TempDir(), Demo: true, Rich: true})
	if err != nil {
		t.Fatal(err)
	}
	if err = m.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	var voice *handsfree.Service
	srv := newDemo(t, nil, func(o *api.Options) {
		o.Hub, o.Mail, o.AlwaysOn = hub, m, true
		voice, err = handsfree.New(handsfree.Options{Log: zerolog.Nop(), Dir: t.TempDir(), Cloud: true, Store: o.Store, Media: o.Media, Hub: o.Hub})
		if err != nil {
			t.Fatal(err)
		}
		o.Handsfree = voice
	})
	voice.Start(t.Context())
	remote := srv.Remote()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := webaccess.WithVisitor(r.Context(), r.Header.Get("X-Browser"))
		if r.Header.Get("X-Browser") == "laptop" {
			ctx = webaccess.WithComputer(ctx)
		}
		remote.ServeHTTP(w, r.WithContext(ctx))
	}))
	t.Cleanup(func() { ts.Close(); _ = m.Close() })

	type chatPage struct{ Chats []model.Chat }
	type messagePage struct{ Messages []model.Message }
	all := read[chatPage](t, ts, "/v1/chats?filter=all").Chats
	perAccount := map[string]int{}
	account := ""
	for _, c := range all {
		if perAccount[c.AccountID]++; perAccount[c.AccountID] > perAccount[account] {
			account = c.AccountID
		}
	}
	elsewhere := map[string]bool{} // somebody can be on an account that is not kept too
	for _, c := range all {
		if c.AccountID != account {
			elsewhere[c.Title] = true
		}
	}
	var dm model.Chat
	var words, open string // a text in what is kept, and a message that is not
	for _, c := range all {
		for _, x := range read[messagePage](t, ts, "/v1/messages?chat_ids="+c.ID).Messages {
			switch {
			case c.AccountID != account:
				open = x.ID
			case c.Kind == "dm" && !elsewhere[c.Title] && (dm.ID == "" || dm.ID == c.ID) && len(x.Text) > 12:
				dm, words = c, x.Text[:12]
			}
		}
	}
	if dm.ID == "" || open == "" {
		t.Fatalf("the demo has no chats for this: %q %q", dm.ID, open)
	}
	before := len(read[messagePage](t, ts, "/v1/messages?chat_ids="+dm.ID).Messages)
	if code, out := asBrowser(t, ts, "laptop", "PUT", "/v1/web/kept", map[string]any{"ids": []string{account, "mdemo-home", "mdemo-work"}}); code != 204 {
		t.Fatal(code, out)
	}

	// The laptop says first what there is to find, so that an empty answer to the phone means something.
	counts := "/v1/shared/counts?account_id=" + account
	_, known := asBrowser(t, ts, "laptop", "GET", counts, nil)
	if _, none := asBrowser(t, ts, "phone", "GET", counts, nil); none == known || strings.Trim(none, `{}[]":,0abcdefghijklmnopqrstuvwxyz_`+"\n") != "" {
		t.Errorf("the phone counts %s, and the laptop %s", none, known)
	}
	rule, _ := json.Marshal(map[string]any{"name": "x", "when": map[string]any{"text": []string{words}}, "then": map[string]any{"archive": true}})
	if code, out := rawBrowser(t, ts, "laptop", "POST", "/v1/rules/try", string(rule)); code != 200 || !strings.Contains(out, dm.ID) {
		t.Errorf("the laptop tries a rule: %d %.300s", code, out)
	}
	if _, out := rawBrowser(t, ts, "phone", "POST", "/v1/rules/try", string(rule)); strings.Contains(out, dm.ID) || strings.Contains(out, words) {
		t.Errorf("a rule finds %.300s", out)
	}
	for _, c := range [][3]string{
		{"POST", "/v1/messages/" + open + "/forward", `{"chat_id":"` + dm.ID + `","client_txn_id":"a"} x`},
		{"POST", "/v1/messages/" + open + "/forward", `{"chat_id":"` + dm.ID + `","client_txn_id":"b"}{}`},
		{"PATCH", "/v1/chats", `{"ids":["` + dm.ID + `"],"patch":{"archived":true}} x`},
		{"PATCH", "/v1/chats", `{"ids":["` + dm.ID + `"],"patch":{"archived":true},"chat_id":5}`},
		{"PUT", "/v1/chats/" + dm.ID + "/members/a%2Fb/admin", `{"admin":true}`},
		{"DELETE", "/v1/messages/" + open + "x%2Fy/reactions/x", ""},
	} {
		if code, out := rawBrowser(t, ts, "phone", c[0], c[1], c[2]); code < 400 || code >= 500 {
			t.Errorf("%s %s: %d %.200s", c[0], c[1], code, out)
		}
	}

	// Hands-free knows nothing of it, and does nothing with it.
	if _, names := asBrowser(t, ts, "laptop", "GET", "/v1/handsfree/names", nil); !strings.Contains(names, dm.Title) {
		t.Errorf("the laptop does not hear of %q: %.300s", dm.Title, names)
	}
	if _, names := asBrowser(t, ts, "phone", "GET", "/v1/handsfree/names", nil); strings.Contains(names, dm.Title) {
		t.Errorf("it knows the name of %q", dm.Title)
	}
	say := func(client, text string) string {
		raw, _ := json.Marshal(map[string]any{"text": text, "client": client, "zone": "Europe/Amsterdam"})
		code, out := rawBrowser(t, ts, "phone", "POST", "/v1/handsfree/turn", string(raw))
		if code != 200 {
			t.Fatalf("%s: %d %s", text, code, out)
		}
		return out
	}
	for _, text := range []string{"read my mail", "read the messages from " + dm.Title} {
		if out := say("a", text); strings.Contains(out, words) || strings.Contains(out, "Cloudvault") {
			t.Errorf("%s: %.300s", text, out)
		}
	}
	say("b", "send a message to "+dm.Title+" that this may not arrive")
	say("b", "yes")
	_, out := asBrowser(t, ts, "laptop", "GET", "/v1/messages?chat_ids="+dm.ID, nil)
	var now messagePage
	if err = json.Unmarshal([]byte(out), &now); err != nil || len(now.Messages) != before || strings.Contains(out, "may not arrive") {
		t.Errorf("%d messages became %d (%v)", before, len(now.Messages), err)
	}
	if _, out = asBrowser(t, ts, "laptop", "GET", "/v1/chats/"+dm.ID, nil); strings.Contains(out, `"archived":true`) {
		t.Error("the phone archived it")
	}
}

// What hands-free asks a computer has text of chats in it: only the browser that talks gets that.
func TestTheQuestionOfAVoiceGoesToOneBrowser(t *testing.T) {
	t.Parallel()
	_, srv := serveBrowsers(t)
	ask := map[string]any{"id": "1", "client": "c", "session": "phone"}
	if _, ok := srv.EventFor(t.Context(), "tablet", "handsfree.ask", ask); ok {
		t.Error("another browser gets it")
	}
	got, ok := srv.EventFor(t.Context(), "phone", "handsfree.ask", ask)
	if !ok {
		t.Fatal("the browser that asks does not get it")
	}
	if raw, _ := json.Marshal(got); strings.Contains(string(raw), "session") || ask["session"] != "phone" {
		t.Errorf("it is %s", raw)
	}
}
