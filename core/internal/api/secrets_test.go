package api_test

import (
	"context"
	"encoding/json"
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
	"github.com/IAMichan/atrium/core/internal/vault"
)

// secretWorld is an Atrium and somebody else on WhatsApp.
type secretWorld struct {
	t    *testing.T
	ts   *httptest.Server
	st   *store.Store
	srv  *api.Server
	ring *secret.Ring
	chat model.Chat
	n    int
}

func newSecretWorld(t *testing.T) *secretWorld {
	t.Helper()
	w := &secretWorld{t: t}
	w.srv = newDemo(t, nil, func(o *api.Options) { w.st, w.ring = o.Store, o.Secrets })
	w.ts = httptest.NewServer(w.srv.Handler())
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
		{"POST", "/v1/agent/chats/" + chat.ID + "/secrets/waiting"}, {"DELETE", "/v1/agent/messages/" + ask.ID + "/secret/waiting"},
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

// wait writes a secret for somebody without a key.
func (w *secretWorld) wait(text string, ask bool) (m model.Message, code int) {
	w.t.Helper()
	var raw json.RawMessage // an error is no message
	code = call(w.t, w.ts, "POST", "/v1/chats/"+w.chat.ID+"/secrets/waiting", map[string]any{"text": text, "line": "Geheim", "ask": ask}, &raw)
	if code == 200 {
		if err := json.Unmarshal(raw, &m); err != nil {
			w.t.Fatal(err)
		}
	}
	return m, code
}

func (w *secretWorld) message(id string) *model.Message {
	w.t.Helper()
	m, err := w.st.GetMessage(context.Background(), id)
	if err != nil {
		w.t.Fatal(err)
	}
	return m
}

// got gives the secrets that went out, as the owner of a key reads them.
func (w *secretWorld) got(key secret.Key) (out []string) {
	w.t.Helper()
	list, _, err := w.st.ListMessages(context.Background(), []string{w.chat.ID}, 0, 200)
	if err != nil {
		w.t.Fatal(err)
	}
	for _, m := range list {
		if !m.Sender.IsMe || m.Secret == nil || m.Secret.Kind != secret.KindSecret {
			continue
		}
		text, _, err := secret.Open([]secret.Key{key}, w.raw(m.ID))
		if err != nil {
			text = err.Error()
		}
		out = append(out, text)
	}
	return out
}

func (w *secretWorld) until(what string, ok func() bool) {
	w.t.Helper()
	for end := time.Now().Add(10 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(end) {
			w.t.Fatal("never happened: " + what)
		}
	}
}

func (w *secretWorld) sendWaiting() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); w.srv.SendWaitingSecrets(ctx) }()
	w.t.Cleanup(func() { cancel(); <-done })
}

func TestASecretWaitsUntilTheOtherPersonAllowsIt(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	if !w.state().CanWait {
		t.Fatal("it cannot wait")
	}
	ask, code := w.wait("one", true)
	if code != 200 || ask.Secret == nil || ask.Secret.Kind != "ask" || ask.Secret.Waiting != 1 {
		t.Fatalf("%d %+v", code, ask.Secret)
	}
	if again, code := w.wait("two", false); code != 200 || again.ID != ask.ID || again.Secret.Waiting != 2 {
		t.Fatalf("the second: %d %+v", code, again)
	}
	list, err := w.st.WaitingSecrets(context.Background())
	if err != nil || len(list) != 2 || strings.Contains(string(list[0].Sealed), "one") {
		t.Fatalf("stored: %v %v", list, err)
	}

	w.sendWaiting()
	time.Sleep(50 * time.Millisecond)
	bob := secret.NewKey()
	if got := w.got(bob); len(got) != 0 {
		t.Fatalf("sent without a key: %q", got)
	}
	w.comes("ok\n" + secret.Card(bob.Public(), false))
	w.until("both are sent", func() bool { return w.message(ask.ID).Secret.Waiting == 0 })
	if got := w.got(bob); len(got) != 2 || got[0] != "one" || got[1] != "two" {
		t.Errorf("bob reads %q", got)
	}
	if _, code = w.wait("three", true); code != http.StatusConflict {
		t.Errorf("waiting for somebody with a key: %d", code)
	}
}

func TestAWaitingSecretCanBeCancelled(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	ask, _ := w.wait("one", true)
	path := "/v1/messages/" + ask.ID + "/secret/waiting"
	var after model.Message
	if code := call(t, w.ts, "DELETE", path, nil, &after); code != 200 || after.Secret.Waiting != 0 {
		t.Fatalf("cancel: %d %+v", code, after.Secret)
	}
	if code := call(t, w.ts, "DELETE", path, nil, nil); code != http.StatusConflict {
		t.Errorf("cancel twice: %d", code)
	}
	// Taking back the question takes back what waits for it.
	if again, code := w.wait("two", false); code != 200 || again.ID != ask.ID {
		t.Fatalf("again: %d", code)
	}
	if _, err := w.st.MarkMessageDeleted(context.Background(), ask.ID); err != nil {
		t.Fatal(err)
	}
	if list, err := w.st.WaitingSecrets(context.Background()); err != nil || len(list) != 0 {
		t.Errorf("after deleting the question: %v %v", list, err)
	}
}

// One that was sealed with the key of another computer cannot go, and says so.
func TestAWaitingSecretWithAProblemStays(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	ask, _ := w.wait("one", true)
	w.ring.Vault = vault.InMemory()
	bob := secret.NewKey()
	w.comes("ok\n" + secret.Card(bob.Public(), false))
	w.sendWaiting()
	w.until("the problem shows", func() bool { return w.message(ask.ID).Secret.Problem != "" })
	if got := w.got(bob); len(got) != 0 || w.message(ask.ID).Secret.Waiting != 1 {
		t.Errorf("sent %q", got)
	}
	var again model.Message
	if code := call(t, w.ts, "POST", "/v1/messages/"+ask.ID+"/secret/waiting", nil, &again); code != 200 {
		t.Errorf("again: %d", code)
	}
}

func TestASecretDoesNotWaitInAGroup(t *testing.T) {
	t.Parallel()
	w := newSecretWorld(t)
	var page struct{ Chats []model.Chat }
	call(t, w.ts, "GET", "/v1/chats", nil, &page)
	for _, c := range page.Chats {
		if c.Kind == "group" && c.Network == "whatsapp" {
			w.chat = c
			if _, code := w.wait("x", true); code != 400 {
				t.Errorf("in a group: %d", code)
			}
			return
		}
	}
	t.Fatal("no group")
}
