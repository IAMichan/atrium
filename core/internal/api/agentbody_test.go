package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/agent"
)

func TestAnAgentSaysEverythingOnce(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "ask")
	head := map[string]string{"Authorization": "Bearer " + agentKey(t, dir)}
	c := startMCP(t, dir)
	chat := "/v1/agent/chats/" + aChat(c)
	refused := func(want, method, path, body string) {
		t.Helper()
		code, out := rawCall(t, ts, head, method, path, body)
		var open []agent.Request
		call(t, ts, "GET", "/v1/agent-requests", nil, &open)
		if code != http.StatusBadRequest || !strings.Contains(out, want) || len(open) > 0 {
			t.Errorf("%s %s %s: %d with %d questions: %.200s", method, path, body, code, len(open), out)
		}
	}
	for _, body := range []string{
		`{"text":"one","text":null}`, `{"text":"one","text":"two"}`, `{"Text":"one","text":null}`, `{"\u0074ext":"one","text":"two"}`,
		`{"text":"one","mentions":[{"person_id":"a","Person_ID":"b"}]}`, `{"text":"one","reply_to":"a","reply_tO":"b"}`,
	} {
		refused("every field once", "POST", chat+"/messages", body)
	}
	refused("every field once", "POST", chat+"/scheduled", `{"text":"one","send_at":4102444800000,"Send_at":null}`)
	refused("every field once", "POST", "/v1/agent/calendar/events", `{"title":"one","title":"two"}`)
	refused("every field once", "POST", "/v1/agent/requests", `{"action":"add","action":"move"}`)
	refused("every field once", "POST", "/v1/agent/app", `{"type":"a","Type":"b"}`)
	refused("Invalid JSON", "POST", chat+"/messages", `{"text":"one"} {"text":"two"}`)

	// Another option in the address could change what happens without a word in the question.
	refused("Unknown option", "DELETE", chat+"?here=1", "")
	refused("Unknown option", "DELETE", chat+"?series=1", "")
	refused("Unknown option", "POST", chat+"/messages?at=x", `{"text":"one"}`)

	// The same name in two objects is fine, and what is sent is what was shown.
	asked := make(chan agent.Request, 1)
	go func() { asked <- answer(t, ts, "accepted") }()
	code, out := rawCall(t, ts, head, "POST", chat+"/messages", `{"text":"This once","client_txn_id":"a","mentions":[]}`)
	if r := <-asked; r.Act == nil || r.Act.Text != "This once" || code != http.StatusAccepted || !strings.Contains(out, "This once") {
		t.Errorf("%d %s", code, out)
	}

	// A null is what the route makes of it: no text, in the question and in the chat.
	go func() { asked <- answer(t, ts, "accepted") }()
	_, out = rawCall(t, ts, head, "POST", chat+"/messages", `{"text":null}`)
	if r := <-asked; r.Act == nil || r.Act.Text != "" || !strings.Contains(out, `"failed"`) {
		t.Errorf("%s", out)
	}
}

func TestAnAgentSaysEverythingOnceInMail(t *testing.T) {
	t.Parallel()
	ts, dir, _ := serveMail(t)
	setAgent(t, ts, "full")
	head := map[string]string{"Authorization": "Bearer " + agentKey(t, dir)}
	for path, body := range map[string]string{
		"send":     `{"mailbox_id":"a","to":[{"email":"a@example.org","email":"b@example.org"}]}`,
		"drafts":   `{"mailbox_id":"a","text":"one","Text":"two"}`,
		"change":   `{"ids":["a"],"change":"read","change":"trash"}`,
		"requests": `{"action":"mail_add","Action":"mail_remove"}`,
	} {
		if code, out := rawCall(t, ts, head, "POST", "/v1/agent/mail/"+path, body); code != http.StatusBadRequest || !strings.Contains(out, "every field once") {
			t.Errorf("%s: %d %s", path, code, out)
		}
	}
}

func TestTheQuestionSaysThatAChatGoesForBoth(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "ask")
	head := map[string]string{"Authorization": "Bearer " + agentKey(t, dir)}
	chat := "/v1/agent/chats/" + aChat(startMCP(t, dir))
	for query, want := range map[string]string{"": "delete_chat", "?both=false": "delete_chat", "?both=true": "delete_chat_both"} {
		asked := make(chan agent.Request, 1)
		go func() { asked <- answer(t, ts, "declined") }()
		rawCall(t, ts, head, "DELETE", chat+query, "")
		if r := <-asked; r.Act == nil || r.Act.Kind != want {
			t.Errorf("%q asks %+v, want %s", query, r.Act, want)
		}
	}
}
