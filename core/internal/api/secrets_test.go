package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/agent"
	"github.com/IAMichan/atrium/core/internal/api"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
	"github.com/IAMichan/atrium/core/internal/store"
)

// secretWorld is an Atrium and somebody else on WhatsApp.
type secretWorld struct {
	t    *testing.T
	ts   *httptest.Server
	st   *store.Store
	chat model.Chat
	n    int
}

func newSecretWorld(t *testing.T) *secretWorld {
	t.Helper()
	w := &secretWorld{t: t}
	srv := newDemo(t, nil, func(o *api.Options) { w.st = o.Store })
	w.ts = httptest.NewServer(srv.Handler())
	t.Cleanup(w.ts.Close)
	var page struct{ Chats []model.Chat }
	call(t, w.ts, "GET", "/v1/chats", nil, &page)
	for _, c := range page.Chats {
		if c.Network == "whatsapp" && c.Kind == "dm" && !c.Blocked && !c.ReadOnly {
			full, err := w.st.GetChat(context.Background(), c.ID) // the app does not get who it is
			if err != nil {
				t.Fatal(err)
			}
			w.chat = *full
			return w
		}
	}
	t.Fatal("no direct chat")
	return nil
}

// comes is a message of the other person, as WhatsApp gives it.
func (w *secretWorld) comes(text string) *model.Message {
	w.t.Helper()
	w.n++
	m, err := w.st.InsertMessage(context.Background(), store.NewMessage{
		ID: "secret-test-" + string(rune('a'+w.n)), ChatID: w.chat.ID, SenderID: w.chat.OtherRemoteID, SenderName: "Bob", Text: text,
		Timestamp: time.Now().UnixMilli() + int64(w.n), CountUnread: true,
	})
	if err != nil {
		w.t.Fatal(err)
	}
	return m
}

func (w *secretWorld) state() (s model.ChatSecrets) {
	w.t.Helper()
	if code := call(w.t, w.ts, "GET", "/v1/chats/"+w.chat.ID+"/secrets", nil, &s); code != 200 {
		w.t.Fatalf("secrets: %d", code)
	}
	if len(s.People) != 1 {
		w.t.Fatalf("people: %+v", s.People)
	}
	return s
}

func (w *secretWorld) send(text string, p model.SecretPerson, out any) int {
	w.t.Helper()
	return call(w.t, w.ts, "POST", "/v1/chats/"+w.chat.ID+"/secrets", map[string]any{
		"text": text, "line": "Geheim bericht", "people": []any{map[string]string{"id": p.ID, "key": p.Key}},
	}, out)
}

func (w *secretWorld) open(id string) (o model.OpenedSecret, code int) {
	w.t.Helper()
	return o, call(w.t, w.ts, "POST", "/v1/messages/"+id+"/secret", nil, &o)
}

// raw is what the network has of a message.
func (w *secretWorld) raw(id string) secret.Wire {
	w.t.Helper()
	m, err := w.st.GetMessage(context.Background(), id)
	if err != nil || m.Secret == nil {
		w.t.Fatal("not a secret", err)
	}
	wire, ok := secret.Read(m.Secret.Raw)
	if !ok {
		w.t.Fatalf("the network has %q", m.Secret.Raw)
	}
	return wire
}

func TestSecretsGoBothWaysAndOnlyAtriumReadsThem(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	if s := w.state(); s.People[0].State != model.SecretNone || s.Shared {
		t.Fatalf("before a key: %+v", s)
	}
	const text = "  password: hunter2\n\n"
	if code := w.send(text, model.SecretPerson{ID: w.chat.OtherRemoteID}, nil); code != http.StatusConflict {
		t.Errorf("without a key: %d", code)
	}

	var ask model.Message
	if code := call(t, w.ts, "POST", "/v1/chats/"+w.chat.ID+"/secrets/key", map[string]any{"ask": true}, &ask); code != 200 {
		t.Fatalf("ask: %d", code)
	}
	mine, ok := w.raw(ask.ID).Key()
	if !ok || ask.Kind != model.KindSecret || ask.Secret.Kind != "ask" || !w.state().Shared {
		t.Fatalf("the card: %+v", ask)
	}

	bob := secret.NewKey()
	w.comes("You can send me secrets now.\n" + secret.Card(bob.Public(), false))
	s := w.state()
	if p := s.People[0]; p.State != model.SecretReady || p.Key != bob.Public().String() || p.Code != secret.Code(mine, bob.Public()) || s.Room <= 0 {
		t.Fatalf("with a key: %+v", s)
	}

	var sent model.Message
	if code := w.send(text, s.People[0], &sent); code != 200 {
		t.Fatalf("send: %d", code)
	}
	if sent.Text != "Secret message" || sent.HTML != "" || sent.Secret == nil {
		t.Errorf("in the chat: %+v", sent)
	}
	if got, from, err := secret.Open([]secret.Key{bob}, w.raw(sent.ID)); err != nil || got != text || from != mine {
		t.Errorf("bob reads %q: %v", got, err)
	}
	if o, code := w.open(sent.ID); code != 200 || o.Text != text || o.From != "you" {
		t.Errorf("reading it back: %d %+v", code, o)
	}

	line, err := secret.Seal(bob, []secret.Public{mine}, "from bob")
	if err != nil {
		t.Fatal(err)
	}
	got := w.comes("Secret\n" + line)
	if o, code := w.open(got.ID); code != 200 || o.Text != "from bob" || o.From != "known" {
		t.Errorf("from bob: %d %+v", code, o)
	}
	var found struct{ Messages []model.Message }
	call(t, w.ts, "GET", "/v1/search?q=atrium-secret", nil, &found)
	for _, m := range found.Messages {
		if m.Secret != nil {
			t.Error("search finds what the network has")
		}
	}
	for _, path := range []string{"/v1/messages/" + sent.ID + "/forward", "/v1/messages/" + sent.ID} {
		method := "POST"
		if !strings.HasSuffix(path, "forward") {
			method = "PATCH"
		}
		if code := call(t, w.ts, method, path, map[string]string{"chat_id": w.chat.ID, "text": "x"}, nil); code != 400 {
			t.Errorf("%s %s: %d", method, path, code)
		}
	}

	// Taking it back leaves nothing, also not what is kept of other deleted messages.
	if _, err = w.st.MarkMessageDeleted(context.Background(), sent.ID); err != nil {
		t.Fatal(err)
	}
	if m, _ := w.st.GetMessage(context.Background(), sent.ID); m.Kept || m.Secret != nil {
		t.Errorf("after deleting: %+v", m)
	}
	if _, code := w.open(sent.ID); code != 400 {
		t.Errorf("a deleted secret opens: %d", code)
	}
}

func TestNothingGoesToANewKeyBeforeThePersonSaysSo(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	first, second := secret.NewKey(), secret.NewKey()
	w.comes("hi\n" + secret.Card(first.Public(), true))
	before := w.state().People[0]
	trust := "/v1/chats/" + w.chat.ID + "/secrets/people/" + url.PathEscape(before.ID)
	if code := call(t, w.ts, "PUT", trust, map[string]any{"key": before.Key, "verified": true}, nil); code != 200 || !w.state().People[0].Verified {
		t.Fatalf("verify: %d", code)
	}

	w.comes("hi\n" + secret.Card(second.Public(), false))
	after := w.state().People[0]
	if after.State != model.SecretChanged || after.Verified || after.Key != second.Public().String() {
		t.Fatalf("another key: %+v", after)
	}
	for _, p := range []model.SecretPerson{before, after} {
		if code := w.send("x", p, nil); code != http.StatusConflict {
			t.Errorf("sent to %s: %d", p.State, code)
		}
	}
	line, _ := secret.Seal(second, []secret.Public{myKey(t, w)}, "is it me?")
	m := w.comes(line)
	if o, code := w.open(m.ID); code != 200 || o.From != "other" {
		t.Errorf("made with the new key: %d %+v", code, o)
	}
	if code := call(t, w.ts, "PUT", trust, map[string]any{"key": before.Key}, nil); code != http.StatusConflict {
		t.Errorf("agreeing to a key that is not the last: %d", code)
	}
	if code := call(t, w.ts, "PUT", trust, map[string]any{"key": after.Key}, nil); code != 200 {
		t.Fatalf("agree: %d", code)
	}
	if code := w.send("x", w.state().People[0], nil); code != 200 {
		t.Errorf("after agreeing: %d", code)
	}
	if o, _ := w.open(m.ID); o.From != "known" {
		t.Errorf("after agreeing: %+v", o)
	}
}

func myKey(t *testing.T, w *secretWorld) secret.Public {
	t.Helper()
	var m model.Message
	if code := call(t, w.ts, "POST", "/v1/chats/"+w.chat.ID+"/secrets/key", map[string]any{}, &m); code != 200 {
		t.Fatalf("my key: %d", code)
	}
	key, _ := w.raw(m.ID).Key()
	return key
}

func TestASecretThatIsNotForYouSaysSo(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	bob := secret.NewKey()
	line, _ := secret.Seal(bob, []secret.Public{bob.Public()}, "x")
	for text, want := range map[string]string{line: "not_for_you", line[:len(line)-8]: "damaged", "atrium-secret/9/AAAA": "newer"} {
		m := w.comes(text)
		var out struct {
			Error struct{ Code string }
		}
		if code := call(t, w.ts, "POST", "/v1/messages/"+m.ID+"/secret", nil, &out); code != http.StatusConflict || out.Error.Code != want {
			t.Errorf("%d %q, want %q", code, out.Error.Code, want)
		}
	}
}

// An agent sees that there is a secret, and has no way to what it says or what the network has.
func TestAgentsDoNotGetSecrets(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	if code := call(t, ts, "PUT", "/v1/agent-access", map[string]any{"enabled": true, "level": string(agent.LevelFull)}, nil); code != 200 {
		t.Fatalf("turning on: %d", code)
	}
	key := agentKey(t, dir)
	chat := firstChat(t, ts)
	var ask model.Message
	if code := call(t, ts, "POST", "/v1/chats/"+chat.ID+"/secrets/key", map[string]any{"ask": true}, &ask); code != 200 {
		t.Fatalf("ask: %d", code)
	}
	for _, r := range [][2]string{
		{"GET", "/v1/agent/chats/" + chat.ID + "/secrets"}, {"POST", "/v1/agent/chats/" + chat.ID + "/secrets"},
		{"POST", "/v1/agent/messages/" + ask.ID + "/secret"}, {"POST", "/v1/messages/" + ask.ID + "/secret"},
	} {
		req, _ := http.NewRequest(r[0], ts.URL+r[1], strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer "+key)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode < 400 {
			t.Errorf("%s %s: %d", r[0], r[1], res.StatusCode)
		}
	}
}
