package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAnAgentDoesNotSeeALockedChat(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "full")
	c := startMCP(t, dir)
	club := chatNamed(t, ts, "Sunday football")
	count := func() int {
		var list struct{ Chats []struct{ ID string } }
		c.must("list_chats", map[string]any{"limit": 100}, &list)
		return len(list.Chats)
	}
	was := count()
	if code := call(t, ts, "PATCH", "/v1/chats/"+club.ID, map[string]any{"locked": true}, nil); code != 200 {
		t.Fatalf("locking returned %d", code)
	}
	if now := count(); now != was-1 {
		t.Errorf("%d chats, first %d", now, was)
	}
	key := agentKey(t, dir)
	for path, body := range map[string]any{
		"/v1/agent/chats/" + club.ID: map[string]any{"Locked": false},
		"/v1/agent/chats":            map[string]any{"ids": []string{club.ID}, "patch": map[string]any{"locked": false}},
	} {
		if code := callAs(t, ts, key, "PATCH", path, body); code != 403 {
			t.Errorf("%s: an agent opened a locked chat: %d", path, code)
		}
	}
}

// callAs makes a request with another key than that of the app.
func callAs(t *testing.T, ts *httptest.Server, key, method, path string, body any) int {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(t.Context(), method, ts.URL+path, bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+key)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	return res.StatusCode
}
