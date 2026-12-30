package api

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/coder/websocket"
	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/media"
	"github.com/IAMichan/atrium/core/internal/store"
	"github.com/IAMichan/atrium/core/internal/sync"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// More computers can show at once, each asked with ?at=.
func TestMoreComputersBeside(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := t.TempDir()
	hub := events.NewHub()
	st, err := store.Open(ctx, filepath.Join(dir, "atrium.db"), hub)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	md, err := media.New(filepath.Join(dir, "media"))
	if err != nil {
		t.Fatal(err)
	}
	eng, err := sync.New(sync.Options{Log: zerolog.Nop(), Store: st, Hub: hub, Dir: filepath.Join(dir, "sync")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = eng.Close() })

	var asked string
	from := func(name string) *elsewhere {
		return &elsewhere{on: true, answer: func(w http.ResponseWriter, r *http.Request) {
			asked = r.URL.RawQuery
			if strings.HasPrefix(r.URL.Path, "/v1/media/") && !strings.HasSuffix(r.URL.Path, name) {
				writeError(w, http.StatusNotFound, "not_found", "Not found")
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `"`+name+`"`)
		}}
	}
	cloud := from("cloud")
	cloud.list = []webaccess.Source{{ID: "cloud", Name: sync.CloudName, AlwaysOn: true}, {ID: "asus", Name: "Asus"}, {ID: "mini", Name: "Mini"}}
	others := map[string]*elsewhere{"asus": from("asus"), "mini": from("mini")}
	s, err := New(Options{Log: zerolog.Nop(), Store: st, Media: md, Sync: eng, Hub: hub, Token: strings.Repeat("t", 20), Source: cloud,
		Beside: func(id string) Source { return others[id] }})
	if err != nil {
		t.Fatal(err)
	}
	h := s.followed(s.routes())
	expect := func(method, path, body string, want int, text string) {
		t.Helper()
		if code, out := ask(t, h, method, path, body); code != want || !strings.Contains(out, text) {
			t.Errorf("%s %s: %d %s", method, path, code, out)
		}
	}
	_, _, changes, stop := hub.Subscribe(0)
	defer stop()
	changed := func() (yes bool) {
		for {
			select {
			case e := <-changes:
				yes = yes || e.Type == sourceChanged
			default:
				return yes
			}
		}
	}
	beside := func(want ...string) {
		t.Helper()
		got := []string{}
		for _, f := range eng.Beside() {
			got = append(got, f.ID)
		}
		if !slices.Equal(got, want) {
			t.Errorf("beside: %v, not %v", got, want)
		}
	}

	expect("GET", "/v1/chats?at=asus", "", http.StatusServiceUnavailable, "offline") // not chosen
	expect("PUT", "/v1/sync/beside", `{}`, http.StatusBadRequest, "")
	expect("PUT", "/v1/sync/beside", `{"ids":["nobody"]}`, http.StatusBadRequest, "")
	expect("PUT", "/v1/sync/source", `{"id":"cloud","here":true}`, http.StatusOK, "")
	expect("PUT", "/v1/sync/beside", `{"ids":["asus","mini","asus"]}`, http.StatusOK, `"beside":[]`) // nobody is signed in
	beside("asus", "mini")
	if !changed() {
		t.Error("the windows do not know")
	}

	cloud.list[2].Name = "Mac mini" // it got another name there
	expect("GET", "/v1/sync/sources", "", http.StatusOK, "Mac mini")
	if beside("asus", "mini"); eng.Beside()[1].Name != "Mac mini" || changed() {
		t.Errorf("%+v", eng.Beside())
	}

	expect("GET", "/v1/chats", "", http.StatusOK, "cloud")
	expect("GET", "/v1/chats?limit=5&at=asus", "", http.StatusOK, "asus")
	if asked != "limit=5" {
		t.Errorf("asked with %q", asked)
	}
	expect("GET", "/v1/chats?at=mini", "", http.StatusOK, "mini")
	// What is about this computer or the account never goes there.
	expect("GET", "/v1/sync/sources?at=asus", "", http.StatusNotFound, "")
	expect("PUT", "/v1/sync/options?at=asus", `{}`, http.StatusNotFound, "")

	// The address of a file does not say where it is.
	for _, name := range []string{"cloud", "asus", "mini"} {
		expect("GET", "/v1/media/"+name, "", http.StatusOK, name)
	}
	expect("GET", "/v1/media/nowhere", "", http.StatusNotFound, "not_found")
	others["asus"].err = webaccess.ErrOffline
	expect("GET", "/v1/media/mini", "", http.StatusOK, "mini")
	expect("GET", "/v1/chats?at=asus", "", http.StatusServiceUnavailable, "offline")

	for path, want := range map[string]int{"/v1/stream?at=asus": http.StatusServiceUnavailable, "/v1/stream?at=x": http.StatusServiceUnavailable, "/v1/stream?at=mini": http.StatusUpgradeRequired} {
		w := httptest.NewRecorder()
		if h.ServeHTTP(w, httptest.NewRequest("GET", path, nil)); w.Code != want {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
	// Its changes come in, but not what is about that computer itself.
	ts := httptest.NewServer(h)
	defer ts.Close()
	others["mini"].says = []string{"sync.status", "message.upserted", "web.limit"}
	conn, res, err := websocket.Dial(ctx, ts.URL+"/v1/stream?at=mini&since=7", nil)
	if err != nil {
		t.Fatal(err)
	}
	if res != nil && res.Body != nil {
		_ = res.Body.Close()
	}
	defer func() { _ = conn.CloseNow() }()
	for _, want := range []string{"message.upserted", "web.limit"} {
		if _, raw, err := conn.Read(ctx); err != nil || !strings.Contains(string(raw), `"`+want+`"`) || !strings.Contains(string(raw), `"seq":7`) {
			t.Errorf("not %s: %s %v", want, raw, err)
		}
	}

	// A browser does not get to another computer through this one.
	r := httptest.NewRequest("GET", "/v1/chats?at=mini", nil)
	if asksBeside(r.WithContext(context.WithValue(r.Context(), remoteKey{}, true))) {
		t.Error("a browser can ask it")
	}

	// The one that takes the place of the cloud is not there twice, and does not come back by itself.
	expect("PUT", "/v1/sync/source", `{"id":"asus"}`, http.StatusOK, "")
	beside("mini")
	expect("PUT", "/v1/sync/source", `{"id":""}`, http.StatusOK, "")
	beside("mini")
	// The followed one stays in sight when the cloud takes its place: it is put beside it first.
	expect("PUT", "/v1/sync/source", `{"id":"asus"}`, http.StatusOK, "")
	changed()
	expect("PUT", "/v1/sync/beside", `{"ids":["mini","asus"]}`, http.StatusOK, "")
	if beside("mini"); changed() {
		t.Error("the windows start again for nothing")
	}
	expect("PUT", "/v1/sync/source", `{"id":"cloud","here":true}`, http.StatusOK, "")
	beside("mini", "asus")
}

// What a computer beside this one gives to no phone or browser, it keeps itself.
func TestKeepingThingsOfAnotherComputerOffBrowsers(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir, hub := t.TempDir(), events.NewHub()
	st, err := store.Open(ctx, filepath.Join(dir, "atrium.db"), hub)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	eng, err := sync.New(sync.Options{Log: zerolog.Nop(), Store: st, Hub: hub, Dir: filepath.Join(dir, "sync")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = eng.Close() })
	var got string
	asus := &elsewhere{on: true, answer: func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got = r.Method + " " + r.URL.Path + " " + string(body)
		w.WriteHeader(http.StatusNoContent)
	}}
	cloud := &elsewhere{on: true, list: []webaccess.Source{{ID: "asus", Name: "Asus"}}}
	s, err := New(Options{Log: zerolog.Nop(), Store: st, Sync: eng, Hub: hub, Token: strings.Repeat("t", 20), Source: cloud,
		Beside: func(string) Source { return asus }})
	if err != nil {
		t.Fatal(err)
	}
	h := s.followed(s.routes())
	const body = `{"id":"asus","ids":["a"]}`
	if code, _ := ask(t, h, "PUT", "/v1/sync/kept", body); code != http.StatusBadRequest || got != "" {
		t.Errorf("it does not show here: %d, asked %q", code, got)
	}
	if err = eng.SetBeside([]sync.Follow{{ID: "asus", Name: "Asus"}}); err != nil {
		t.Fatal(err)
	}
	if code, out := ask(t, h, "PUT", "/v1/sync/kept", body); code != http.StatusNoContent || got != `PUT /v1/web/kept {"ids":["a"]}` {
		t.Errorf("%d %s, asked %q", code, out, got)
	}
	asus.err = webaccess.ErrOffline
	if code, _ := ask(t, h, "PUT", "/v1/sync/kept", body); code != http.StatusServiceUnavailable {
		t.Errorf("it is off: %d", code)
	}
}
