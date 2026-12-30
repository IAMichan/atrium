package agent

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func readClient(t testing.TB, h http.HandlerFunc) *client {
	t.Helper()
	ts := httptest.NewServer(h)
	t.Cleanup(ts.Close)
	dir := t.TempDir()
	data := fmt.Sprintf(`{"url":%q,"token":"test","level":"read"}`, ts.URL)
	if err := os.WriteFile(filepath.Join(dir, accessFile), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	return &client{dir: dir}
}

// Simulate the round trip to an always-on Atrium without needing a network account.
func BenchmarkAgentReads(b *testing.B) {
	var chats []string
	for i := range 12 {
		chats = append(chats, fmt.Sprintf(`{"id":"c%d","unread_count":3,"messages":[{"id":"m"}]}`, i))
	}
	c := readClient(b, func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(10 * time.Millisecond)
		switch r.URL.Path {
		case "/v1/agent/chats":
			fmt.Fprintf(w, `{"chats":[%s]}`, strings.Join(chats, ","))
		case "/v1/agent/messages":
			fmt.Fprint(w, `{"messages":[{"id":"m"}]}`)
		case "/v1/agent/calendar/events":
			fmt.Fprint(w, "[]")
		default:
			fmt.Fprint(w, "{}")
		}
	})
	for _, tc := range []struct{ name, input string }{
		{"unread_messages", "{}"},
		{"get_message", `{"message_id":"m","thread":true,"reads":true,"edits":true}`},
		{"list_planned_mail", "{}"},
		{"list_mail_rules", "{}"},
		{"list_mail_templates", `{"mailbox_id":"m"}`},
		{"list_events", "{}"},
		{"find_free_time", "{}"},
	} {
		b.Run(tc.name, func(b *testing.B) {
			tool, _ := findTool(tc.name)
			for b.Loop() {
				if _, err := tool.do(b.Context(), c, []byte(tc.input)); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func TestAgentReusesConnectionButChecksAccessEveryTime(t *testing.T) {
	var calls atomic.Int32
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		fmt.Fprintf(w, `{"peer":%q}`, r.RemoteAddr)
	})
	first := runTool(t, c, "get_message", `{"message_id":"a"}`)
	second := runTool(t, c, "get_message", `{"message_id":"b"}`)
	if first["peer"] == nil || first["peer"] != second["peer"] {
		t.Fatalf("different connections: %v, %v", first, second)
	}
	if err := os.Remove(filepath.Join(c.dir, accessFile)); err != nil {
		t.Fatal(err)
	}
	if _, err := c.call(t.Context(), "GET", "/messages/c", nil); err != errNotRunning || calls.Load() != 2 {
		t.Fatalf("after revoking access: %v, %d calls", err, calls.Load())
	}
}

func TestMessageIncludesOnlyRequestedParts(t *testing.T) {
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/agent/messages/m":
			fmt.Fprint(w, `{"id":"m"}`)
		case "/v1/agent/messages/m/edits":
			fmt.Fprint(w, `[{"id":"e"}]`)
		case "/v1/agent/messages/m/thread":
			fmt.Fprint(w, `{"total":2}`)
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	})
	out := runTool(t, c, "get_message", `{"message_id":"m","thread":true,"edits":true}`)
	if got := printJSON(out, ""); got != `{"edits":[{"id":"e"}],"id":"m","thread":{"total":2}}` {
		t.Error(got)
	}
}

func TestFullAddressBookPageSkipsNetworkSearch(t *testing.T) {
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/agent/accounts/a/people" || r.URL.Query().Get("q") != "team" {
			t.Errorf("unexpected request %s", r.URL)
		}
		people := []string{`{"id":"other","name":"Other"}`, `{"id":"1","name":"Team"}`}
		for i := range 60 {
			people = append(people, fmt.Sprintf(`{"id":"%d","handle":"@Team%d"}`, i, i))
		}
		fmt.Fprintf(w, "[%s]", strings.Join(people, ","))
	})
	out := runTool(t, c, "find_people", `{"account_id":"a","query":"team"}`)
	people := out["people"].([]any)
	if len(people) != 50 || people[49].(map[string]any)["id"] != "49" {
		t.Fatal(people)
	}
}

func TestUnreadMessagesInOneRequest(t *testing.T) {
	var calls atomic.Int32
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		q := r.URL.Query()
		if r.URL.Path != "/v1/agent/chats" || q.Get("messages_per_chat") != "3" || q.Get("limit") != "40" || q.Get("network") != "signal" {
			t.Errorf("unexpected request %s", r.URL)
		}
		fmt.Fprint(w, `{"chats":[{"id":"a","messages":[]},{"id":"b","messages":[{"id":"m"}]}],"next_cursor":"more"}`)
	})
	out := runTool(t, c, "unread_messages", `{"chats":40,"per_chat":3,"network":"signal"}`)
	if got := printJSON(out, ""); calls.Load() != 1 || got != `{"chats":[{"id":"a","messages":[]},{"id":"b","messages":[{"id":"m"}]}],"more":true}` {
		t.Errorf("%d calls: %s", calls.Load(), got)
	}
}

func TestUnreadMessagesKeepChatOrderOnOlderCores(t *testing.T) {
	var started, active atomic.Int32
	firstBatch := make(chan struct{})
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/agent/chats" {
			fmt.Fprint(w, `{"chats":[{"id":"a","unread_count":1},{"id":"b","unread_count":8},{"id":"c"},{"id":"d"},{"id":"e"}],"next_cursor":"more"}`)
			return
		}
		if n := active.Add(1); n > 4 {
			t.Errorf("%d reads at once", n)
		}
		defer active.Add(-1)
		if started.Add(1) == 4 {
			close(firstBatch)
		}
		select {
		case <-firstBatch:
		case <-r.Context().Done():
			return
		}
		id := r.URL.Query().Get("chat_ids")
		if limit := r.URL.Query().Get("limit"); id == "b" && limit != "3" || id != "b" && limit != "1" {
			t.Errorf("limit %q for %q", limit, id)
		}
		fmt.Fprintf(w, `{"messages":[{"id":%q}]}`, id)
	})
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	tool, _ := findTool("unread_messages")
	out, err := tool.do(ctx, c, []byte(`{"per_chat":3}`))
	if err != nil {
		t.Fatal(err)
	}
	got := printJSON(out, "")
	if got != `{"chats":[{"id":"a","messages":[{"id":"a"}],"unread_count":1},{"id":"b","messages":[{"id":"b"}],"unread_count":8},{"id":"c","messages":[{"id":"c"}]},{"id":"d","messages":[{"id":"d"}]},{"id":"e","messages":[{"id":"e"}]}],"more":true}` {
		t.Error(got)
	}
}

func TestReadAllStopsOnError(t *testing.T) {
	waiting := make(chan struct{})
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/agent/mail/rules":
			close(waiting)
			<-r.Context().Done()
		case "/v1/agent/mail/rules/log":
			select {
			case <-waiting:
			case <-r.Context().Done():
				return
			}
			http.Error(w, `{"error":{"message":"no log"}}`, http.StatusForbidden)
		}
	})
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	tool, _ := findTool("list_mail_rules")
	if _, err := tool.do(ctx, c, nil); err == nil || err.Error() != "no log" || ctx.Err() != nil {
		t.Fatalf("got %v, context %v", err, ctx.Err())
	}
	cancel()
	if err := c.readAll(ctx, read{"/a", new(any)}, read{"/b", new(any)}); err == nil {
		t.Fatal("a cancelled batch succeeded")
	}
}

func TestReadMailsOpensEachIDOnce(t *testing.T) {
	var calls atomic.Int32
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path == "/v1/agent/mail/messages/a" {
			fmt.Fprint(w, `{"id":"a"}`)
			return
		}
		http.Error(w, `{"error":{"message":"gone"}}`, http.StatusNotFound)
	})
	out := runTool(t, c, "read_mails", `{"ids":["a","b","a","b"]}`)
	if got := printJSON(out, ""); calls.Load() != 2 || got != `{"mails":[{"id":"a"},{"error":"gone","id":"b"},{"id":"a"},{"error":"gone","id":"b"}]}` {
		t.Errorf("%d calls: %s", calls.Load(), got)
	}
}

func TestChatFiltersAlsoWorkWithAnOlderCore(t *testing.T) {
	c := readClient(t, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("account_id") != "work" || q.Get("label_id") != "read" {
			t.Errorf("filters missing: %s", q)
		}
		if q.Get("cursor") == "" {
			fmt.Fprint(w, `{"chats":[{"id":"a","account_id":"other","labels":["read"]},{"id":"b","account_id":"work"}],"next_cursor":"2"}`)
			return
		}
		fmt.Fprint(w, `{"chats":[{"id":"c","account_id":"work","labels":["read"]},{"id":"d","account_id":"work","labels":["read"]}]}`)
	})
	out := runTool(t, c, "list_chats", `{"account_id":"work","label_id":"read","limit":1}`)
	if got := printJSON(out, ""); got != `{"chats":[{"account_id":"work","id":"c","labels":["read"]}],"more":true}` {
		t.Error(got)
	}
}
