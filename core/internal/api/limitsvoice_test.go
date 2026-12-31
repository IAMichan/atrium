package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/api"
	"github.com/IAMichan/atrium/core/internal/handsfree"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// voiceBrowsers is an always-on Atrium with hands-free, for browsers as in serveBrowsers.
func voiceBrowsers(t *testing.T) (*httptest.Server, *api.Server) {
	t.Helper()
	srv := newDemo(t, nil, func(o *api.Options) {
		voice, err := handsfree.New(handsfree.Options{Log: zerolog.Nop(), Dir: t.TempDir(), Faster: pace, Cloud: true, Store: o.Store, Media: o.Media, Hub: o.Hub})
		if err != nil {
			t.Fatal(err)
		}
		o.AlwaysOn, o.Handsfree = true, voice
	})
	remote := srv.Remote()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := webaccess.WithVisitor(r.Context(), r.Header.Get("X-Browser"))
		if r.Header.Get("X-Browser") == "laptop" {
			ctx = webaccess.WithComputer(ctx)
		}
		remote.ServeHTTP(w, r.WithContext(ctx))
	}))
	t.Cleanup(ts.Close)
	return ts, srv
}

// rawCall sends a body exactly as it is.
func rawCall(t *testing.T, ts *httptest.Server, head map[string]string, method, path, body string) (int, string) {
	t.Helper()
	r, err := http.NewRequestWithContext(t.Context(), method, ts.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range head {
		r.Header.Set(k, v)
	}
	res, err := ts.Client().Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	out, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, string(out)
}

// chatsOf gives a chat of WhatsApp, and one with somebody on another network. Nobody else has their names.
func chatsOf(t *testing.T, ts *httptest.Server) (hidden, open model.Chat) {
	t.Helper()
	list := read[struct{ Chats []model.Chat }](t, ts, "/v1/chats?filter=all").Chats
	find := func(whatsapp bool) model.Chat {
		at := slices.IndexFunc(list, func(c model.Chat) bool {
			return (c.Network == "whatsapp") == whatsapp && c.Kind == "dm" && !c.Request && !c.ReadOnly && !c.Locked &&
				!slices.ContainsFunc(list, func(o model.Chat) bool {
					return o.ID != c.ID && strings.Contains(o.Title, strings.Fields(c.Title)[0])
				})
		})
		if at < 0 {
			t.Fatal("there is no such chat in the demo")
		}
		return list[at]
	}
	return find(true), find(false)
}

func TestVoiceGetsNothingOfWhatIsLeftOut(t *testing.T) {
	t.Parallel()
	ts, srv := voiceBrowsers(t)
	hidden, open := chatsOf(t, ts)
	turn := func(who, text string) handsfree.Answer {
		t.Helper()
		code, out := asBrowser(t, ts, who, "POST", "/v1/handsfree/turn", map[string]any{"text": text, "client": "x"})
		var a handsfree.Answer
		if code != http.StatusOK || json.Unmarshal([]byte(out), &a) != nil {
			t.Fatalf("%q: %d %s", text, code, out)
		}
		return a
	}
	texts := func(chat string) string {
		t.Helper()
		code, out := asBrowser(t, ts, "laptop", "GET", "/v1/messages?chat_ids="+chat, nil)
		if code != http.StatusOK {
			t.Fatal(code, out)
		}
		return out
	}
	names := func(who string) string {
		_, out := asBrowser(t, ts, who, "GET", "/v1/handsfree/names", nil)
		return out
	}
	if code, out := asBrowser(t, ts, "laptop", "PATCH", "/v1/handsfree", map[string]any{"lang": "en"}); code != http.StatusOK {
		t.Fatal(code, out)
	}

	// A question from before the choice is not answered by a yes after it.
	if a := turn("phone", "send "+hidden.Title+" that this was asked before"); a.Ask != "yes" {
		t.Fatalf("no question: %+v", a)
	}
	if !strings.Contains(names("phone"), hidden.Title) {
		t.Fatal("the name is missing before the choice")
	}
	if code, out := asBrowser(t, ts, "laptop", "PUT", "/v1/web/kept", map[string]any{"ids": []string{hidden.AccountID}}); code >= 300 {
		t.Fatal(code, out)
	}
	turn("phone", "yes")
	if a := turn("phone", "what did you say"); strings.Contains(a.Say, "asked before") {
		t.Errorf("says it again: %q", a.Say)
	}
	if got := names("phone"); strings.Contains(got, hidden.Title) || !strings.Contains(got, strings.Fields(open.Title)[0]) {
		t.Errorf("the names are %s", got)
	}

	if a := turn("phone", "what did "+hidden.Title+" say"); a.ChatID == hidden.ID || strings.Contains(a.Say, " says: ") {
		t.Errorf("reads it: %+v", a)
	}
	turn("phone", "send "+hidden.Title+" that lunch is ready")
	turn("phone", "yes")
	if got := texts(hidden.ID); strings.Contains(got, "asked before") || strings.Contains(got, "unch is ready") {
		t.Error("sent a message in a chat that the browser does not get")
	}

	// What the browser says it shows is no way around it either.
	code, out := asBrowser(t, ts, "phone", "POST", "/v1/handsfree/turn", map[string]any{"text": "reply that I looked", "client": "y", "chat": hidden.ID})
	if code == http.StatusOK && (strings.Contains(out, hidden.Title) || strings.Contains(out, hidden.ID)) {
		t.Errorf("talks about it: %s", out)
	}
	asBrowser(t, ts, "phone", "POST", "/v1/handsfree/turn", map[string]any{"text": "yes", "client": "y"})
	if strings.Contains(texts(hidden.ID), "I looked") {
		t.Error("answered in it")
	}

	// The rest still works, and so does the computer.
	turn("phone", "stop")
	asked, sent := turn("phone", "send "+open.Title+" that lunch is ready"), turn("phone", "yes")
	if !strings.Contains(texts(open.ID), "unch is ready") {
		t.Errorf("nothing is sent to a chat that the browser gets: %+v %+v", asked, sent)
	}
	if a := turn("laptop", "what did "+hidden.Title+" say"); a.ChatID != hidden.ID {
		t.Errorf("the computer does not get it: %+v", a)
	}

	// A question for the AI of a computer has what was said in it.
	ask := map[string]any{"id": "1", "client": "x", "session": "phone"}
	if out, ok := srv.EventFor(t.Context(), "phone", "handsfree.ask", ask); !ok || out.(map[string]any)["session"] != nil || out.(map[string]any)["id"] != "1" {
		t.Errorf("the browser that talks got %v", out)
	}
	if _, ok := srv.EventFor(t.Context(), "tablet", "handsfree.ask", ask); ok {
		t.Error("another browser got it too")
	}
}

func TestALimitIsAboutTheWholeRequest(t *testing.T) {
	t.Parallel()
	ts, _ := voiceBrowsers(t)
	hidden, open := chatsOf(t, ts)
	msgs := read[struct{ Messages []model.Message }](t, ts, "/v1/messages?chat_ids="+open.ID).Messages
	if code, out := asBrowser(t, ts, "laptop", "PUT", "/v1/web/kept", map[string]any{"ids": []string{hidden.AccountID}}); code >= 300 {
		t.Fatal(code, out)
	}
	phone := map[string]string{"X-Browser": "phone"}
	for _, c := range []struct {
		method, path, body string
		want               int
	}{
		// More after the JSON.
		{"PATCH", "/v1/chats", `{"ids":["` + hidden.ID + `"],"patch":{"pinned":true}}`, 404},
		{"PATCH", "/v1/chats", `{"ids":["` + hidden.ID + `"],"patch":{"pinned":true}} x`, 404},
		{"PATCH", "/v1/chats", `{"ids":["` + hidden.ID + `"],"patch":{"pinned":true}}{}`, 404},
		{"POST", "/v1/messages/" + msgs[0].ID + "/forward", `{"chat_id":"` + hidden.ID + `","client_txn_id":"t1"} x`, 404},
		// A part of the address with a slash in it.
		{"DELETE", "/v1/chats/" + hidden.ID + "/members/x", "", 404},
		{"DELETE", "/v1/chats/" + hidden.ID + "/members/x%2Fy", "", 404},
		{"PUT", "/v1/accounts/" + hidden.AccountID + "/spaces/x%2Fy", `{"on":true}`, 404},
		// What is good stays good.
		{"PATCH", "/v1/chats", `{"ids":["` + open.ID + `"],"patch":{"pinned":true}}` + " \r\n\t", 200},
	} {
		if code, out := rawCall(t, ts, phone, c.method, c.path, c.body); code != c.want {
			t.Errorf("%s %s %s: %d, want %d: %.200s", c.method, c.path, c.body, code, c.want, out)
		}
	}
	// Without a limit too, more after the JSON is an error.
	if code, _ := rawCall(t, ts, map[string]string{"X-Browser": "laptop"}, "PATCH", "/v1/chats", `{"ids":["`+hidden.ID+`"],"patch":{"pinned":true}} x`); code != 400 {
		t.Errorf("more after the JSON: %d", code)
	}
}

func TestAFileOfWhatIsLeftOutIsNotSent(t *testing.T) {
	t.Parallel()
	ts, _ := voiceBrowsers(t)
	chats := read[struct{ Chats []model.Chat }](t, ts, "/v1/chats?filter=all").Chats
	on := map[string][]string{} // the accounts of each file
	for _, c := range chats {
		for _, m := range read[struct{ Messages []model.Message }](t, ts, "/v1/messages?limit=200&chat_ids="+c.ID).Messages {
			for _, a := range m.Attachments {
				if !slices.Contains(on[a.ID], c.AccountID) {
					on[a.ID] = append(on[a.ID], c.AccountID)
				}
			}
		}
	}
	// One that the browser cannot open either: the same picture can also show in another place.
	var file, account, other string
	for id, accounts := range on {
		if len(accounts) > 1 {
			continue
		}
		if code, out := asBrowser(t, ts, "laptop", "PUT", "/v1/web/kept", map[string]any{"ids": accounts}); code >= 300 {
			t.Fatal(code, out)
		}
		if code, _ := asBrowser(t, ts, "phone", "GET", "/v1/media/"+id, nil); code == 404 {
			file, account = id, accounts[0]
			break
		}
	}
	for _, c := range chats {
		if c.AccountID != account && c.Capabilities.Attachments {
			other = c.ID
		}
	}
	if file == "" || other == "" {
		t.Fatalf("no file (%q) or chat (%q) to try with", file, other)
	}
	send := map[string]any{"media_id": file, "client_txn_id": "t1"}
	if code, out := asBrowser(t, ts, "phone", "POST", "/v1/chats/"+other+"/messages", send); code != 404 {
		t.Errorf("sent it: %d %s", code, out)
	}
	if code, out := asBrowser(t, ts, "phone", "POST", "/v1/ai/transcribe", map[string]any{"media_id": file}); code != 404 {
		t.Errorf("wrote it out: %d %s", code, out)
	}
	// Who gets everything still can.
	if code, out := asBrowser(t, ts, "laptop", "POST", "/v1/chats/"+other+"/messages", send); code >= 300 {
		t.Errorf("a computer: %d %s", code, out)
	}
}
