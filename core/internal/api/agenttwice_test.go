package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/agent"
)

// The person approves what they see. A body that says two things, or a query that the question does not
// show, would let an agent do something else with that.
func TestAnAgentCannotSayTwoThingsAtOnce(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "ask")
	chat := aChat(startMCP(t, dir))
	for _, c := range []struct{ method, path, body string }{
		{"POST", "/messages", `{"text":"what nobody saw","text":null}`},
		{"POST", "/messages", `{"text":"a","Text":"b"}`},
		{"POST", "/messages", `{"text":"a","\u0074ext":"b"}`},
		{"POST", "/scheduled", `{"text":"later","send_at":4102444800000,"ſend_at":1}`},
		{"DELETE", "?hidden=true", ""},
	} {
		r, err := http.NewRequestWithContext(t.Context(), c.method, ts.URL+"/v1/agent/chats/"+chat+c.path, strings.NewReader(c.body))
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Authorization", "Bearer "+agentKey(t, dir))
		r.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode != http.StatusBadRequest {
			t.Errorf("%s %s %s: %d", c.method, c.path, c.body, res.StatusCode)
		}
	}
	var open []agent.Request
	if call(t, ts, "GET", "/v1/agent-requests", nil, &open); len(open) != 0 {
		t.Errorf("the person is asked about %d of them", len(open))
	}
}
