package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/rs/zerolog"
	"github.com/zalando/go-keyring"

	"github.com/IAMichan/atrium/core/internal/api"
	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/mail"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

func mailOf(t *testing.T, server, made bool) (*mail.Service, func(*api.Options)) {
	t.Helper()
	hub := events.NewHub()
	ctx, cancel := context.WithCancel(context.Background())
	m, err := mail.Open(ctx, mail.Options{Log: zerolog.Nop(), Hub: hub, Dir: t.TempDir(), Server: server, Demo: made})
	if err != nil {
		t.Fatal(err)
	}
	if err = m.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); _ = m.Close() })
	return m, func(o *api.Options) { o.Hub, o.Mail, o.AlwaysOn = hub, m, server }
}

// news is a line that also tells what happens there.
type news struct {
	*line
	say chan webaccess.Event
	// listens gets one for every window that hears the news from now on.
	listens chan struct{}
}

func (n *news) Listen(ctx context.Context, _ uint64, emit func(webaccess.Event) error) error {
	n.listens <- struct{}{}
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case e := <-n.say:
			if err := emit(e); err != nil {
				return err
			}
		}
	}
}

func TestMailOfTheFollowedAtrium(t *testing.T) {
	keyring.MockInit()
	there, on := mailOf(t, true, true)
	remote := httptest.NewServer(newDemo(t, nil, on).Remote())
	t.Cleanup(remote.Close)
	n := &news{&line{url: remote.URL}, make(chan webaccess.Event, 8), make(chan struct{}, 8)}
	mine, at := mailOf(t, false, false)
	here := httptest.NewServer(newDemo(t, nil, func(o *api.Options) { at(o); o.Source = n }).Handler())
	t.Cleanup(here.Close)
	web, err := mine.Add(t.Context(), mail.New{Provider: mail.ProviderOutlook, Email: "a@org.example", Name: "School"})
	if err != nil {
		t.Fatal(err)
	}

	type places struct {
		Can         bool
		Destination string
		Here        []struct{ ID, Error, Outlook string }
	}
	var p places
	boxes := func() (list []mail.Mailbox) {
		t.Helper()
		if code := call(t, here, "GET", "/v1/mail/mailboxes", nil, &list); code != 200 {
			t.Fatal(code)
		}
		return list
	}
	// Without another Atrium there is only this computer, and nowhere to go.
	if code := call(t, here, "GET", "/v1/mail/place", nil, &p); code != 200 || p.Can || len(p.Here) != 1 || len(boxes()) != 1 {
		t.Errorf("%d %+v", code, p)
	}
	if code := call(t, here, "POST", "/v1/mail/place", map[string]any{}, nil); code != http.StatusBadRequest {
		t.Error(code)
	}

	n.on.Store(true)
	theirs, err := there.Mailboxes(t.Context())
	if err != nil || len(theirs) == 0 {
		t.Fatal(err)
	}
	if list := boxes(); len(list) != 1+len(theirs) {
		t.Errorf("%d mailboxes", len(list))
	}
	if code := call(t, here, "GET", "/v1/mail/place", nil, &p); code != 200 || !p.Can || p.Destination == "" || len(p.Here) != 1 || p.Here[0].Error == "" || p.Here[0].Outlook != web.ID {
		t.Errorf("%d %+v", code, p)
	}
	var moved struct {
		Moved int
		Left  []struct{ ID, Error string }
	}
	if code := call(t, here, "POST", "/v1/mail/place", map[string]any{}, &moved); code != 200 || moved.Moved != 0 || len(moved.Left) != 1 ||
		moved.Left[0].ID != web.ID || !strings.Contains(moved.Left[0].Error, "web page") {
		t.Errorf("%d %+v", code, moved)
	}
	// Mail there opens with the same addresses as mail here.
	page, err := there.List(t.Context(), mail.Query{})
	if err != nil || len(page.Messages) == 0 {
		t.Fatal(err)
	}
	var m mail.Message
	if code := call(t, here, "GET", "/v1/mail/messages/"+page.Messages[0].ID, nil, &m); code != 200 || m.Subject != page.Messages[0].Subject {
		t.Errorf("%d %+v", code, m)
	}

	// News from there reaches the app once, also when two windows listen.
	first, second := streamOf(t, here), streamOf(t, here)
	for range 2 { // a stream is open a moment before it listens
		select {
		case <-n.listens:
		case <-time.After(10 * time.Second):
			t.Fatal("a window does not listen")
		}
	}
	for range 2 {
		n.say <- webaccess.Event{Seq: 7, Type: "mail.new", Data: json.RawMessage(`{"mailbox_id":"x"}`)}
	}
	n.say <- webaccess.Event{Seq: 8, Type: "mail.rules", Data: json.RawMessage(`{}`)}
	for _, c := range []*websocket.Conn{first, second} {
		if got := typesUntil(t, c, "mail.rules"); strings.Count(got, "mail.new") != 1 {
			t.Errorf("the app got %s", got)
		}
	}

	// It is off: the mail of this computer goes on.
	n.gone.Store(true)
	if code := call(t, here, "GET", "/v1/mail/messages/"+page.Messages[0].ID, nil, nil); code != http.StatusServiceUnavailable {
		t.Error(code)
	}
	if code := call(t, here, "GET", "/v1/mail/messages", nil, nil); code != 200 {
		t.Error(code)
	}
}

// A browser adds a mailbox with a password to an always-on Atrium, and changes that password there.
func TestBrowserAddsMailboxes(t *testing.T) {
	keyring.MockInit()
	cloud, on := mailOf(t, true, true)
	there := httptest.NewServer(newDemo(t, nil, on).Remote())
	t.Cleanup(there.Close)
	add := func(ts *httptest.Server, provider, email string, more map[string]any) (int, mail.Mailbox) {
		t.Helper()
		var box mail.Mailbox
		var out any = &box
		if provider != mail.ProviderGmail || ts != there {
			out = nil // it is refused
		}
		body := map[string]any{"provider": provider, "email": email, "password": "abcdefghijklmnop"}
		for k, v := range more {
			body[k] = v
		}
		return call(t, ts, "POST", "/v1/mail/mailboxes", body, out), box
	}
	code, box := add(there, mail.ProviderGmail, "new@gmail.com", nil)
	if code != 200 || !box.InCloud {
		t.Fatalf("%d %+v", code, box)
	}
	if code = call(t, there, "PATCH", "/v1/mail/mailboxes/"+box.ID, map[string]string{"password": "ponmlkjihgfedcba"}, nil); code != 200 {
		t.Errorf("a new password: %d", code)
	}
	owner, err := cloud.Add(t.Context(), mail.New{Provider: mail.ProviderMicrosoft, Email: "owner@org.example"})
	if err != nil {
		t.Fatal(err)
	}
	var shared mail.Mailbox
	body := map[string]string{"provider": mail.ProviderMicrosoft, "email": "team@org.example", "session_of": owner.ID}
	if code := call(t, there, "POST", "/v1/mail/mailboxes", body, &shared); code != 200 || !shared.InCloud || shared.SessionOf != owner.ID {
		t.Fatalf("shared mailbox: %d %+v", code, shared)
	}
	delete(body, "session_of")
	if code := call(t, there, "POST", "/v1/mail/mailboxes", body, nil); code != http.StatusForbidden {
		t.Fatalf("new Microsoft account without sign-in: %d", code)
	}
	// These need the app: the page of a provider, or a sign-in that comes back to the computer.
	for _, provider := range []string{mail.ProviderOutlook, mail.ProviderMicrosoft} {
		if code, _ = add(there, provider, "me@org.example", map[string]any{"session_of": box.ID}); code != http.StatusForbidden {
			t.Errorf("%s: %d", provider, code)
		}
	}
	_, at := mailOf(t, false, true)
	computer := httptest.NewServer(newDemo(t, nil, at).Remote())
	t.Cleanup(computer.Close)
	if code, _ = add(computer, mail.ProviderGmail, "new@gmail.com", nil); code != http.StatusForbidden {
		t.Errorf("on a computer: %d", code)
	}
}

func streamOf(t *testing.T, ts *httptest.Server) *websocket.Conn {
	t.Helper()
	conn, res, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(ts.URL, "http")+"/v1/stream",
		&websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + token}}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Body != nil {
		_ = res.Body.Close()
	}
	t.Cleanup(func() { _ = conn.CloseNow() })
	return conn
}

func typesUntil(t *testing.T, c *websocket.Conn, last string) (got string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for !strings.Contains(got, last) {
		_, raw, err := c.Read(ctx)
		if err != nil {
			t.Fatalf("after %q: %v", got, err)
		}
		var e struct{ Type string }
		_ = json.Unmarshal(raw, &e)
		got += e.Type + " "
	}
	return got
}

// A computer that is followed, and a browser, never get to ask what only another computer may ask.
func TestAComputerDoesNotAnswerAboutItsMail(t *testing.T) {
	keyring.MockInit()
	_, on := mailOf(t, false, true)
	srv := newDemo(t, nil, on)
	for name, h := range map[string]http.Handler{"remote": srv.Remote(), "local": srv.Handler()} {
		r := httptest.NewRequest("POST", "/v1/mail/there", strings.NewReader(`{"method":"Mailboxes","args":[]}`))
		r.Host = "127.0.0.1"
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if body, _ := io.ReadAll(w.Body); w.Code != http.StatusForbidden && w.Code != http.StatusNotFound {
			t.Errorf("%s: %d %s", name, w.Code, body)
		}
	}
}
