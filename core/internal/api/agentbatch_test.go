package api_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/agent"
)

type batch struct {
	ID        string `json:"batch_id"`
	RequestID string `json:"request_id"`
	Status    string
	Total     int
	Count     map[string]int
	Mails     []struct {
		To             []string
		Subject, State string
	}
}

func TestAnAgentSendsManyMails(t *testing.T) {
	t.Parallel()
	ts, dir, _ := serveMail(t)
	setAgent(t, ts, "full")
	c := startMCP(t, dir)
	sent := func() int {
		var p mailPage
		call(t, ts, "GET", "/v1/mail/messages?role=sent&mailbox=mdemo-work&limit=200", nil, &p)
		n := 0
		for _, m := range p.Messages {
			if strings.HasPrefix(m.Subject, "Offer for ") {
				n++
			}
		}
		return n
	}
	hundred := func(kind string) map[string]any {
		var mails []map[string]any
		for i := range 100 {
			mails = append(mails, map[string]any{"to": fmt.Sprintf("p%d@example.com", i), "fields": map[string]any{"name": fmt.Sprintf("%s %d", kind, i)}})
		}
		return map[string]any{"mailbox_id": "mdemo-work", "subject": "Offer for {{name}}", "text": "Dear {{ name }},\n\nHello.", "mails": mails}
	}
	follow := func(b batch) batch {
		t.Helper()
		for range 20 {
			if text, failed := c.mail("check_sent_mails", map[string]any{"batch_id": b.ID}, &b); failed {
				t.Fatal(text)
			}
			if b.Status != "sending" {
				break
			}
		}
		return b
	}

	// A mistake in one of them stops them all.
	for name, change := range map[string]func(in map[string]any, last map[string]any){
		"no value for {{name}}": func(_, last map[string]any) { delete(last, "fields") },
		"Mail 100":              func(_, last map[string]any) { last["to"] = "nobody" },
		"same as mail 1": func(_, last map[string]any) {
			last["to"], last["fields"] = "p0@example.com", map[string]any{"name": "wrong 0"}
		},
		"nobody in to": func(_, last map[string]any) { last["to"] = []string{} },
		"600 seconds":  func(in, _ map[string]any) { in["pause_seconds"] = 601 },
		"give 1 to 100 mails": func(in, _ map[string]any) {
			in["mails"] = append(in["mails"].([]map[string]any), map[string]any{"to": "x@example.com"})
		},
	} {
		in := hundred("wrong")
		change(in, in["mails"].([]map[string]any)[99])
		if text, failed := c.mail("send_mails", in, nil); !failed || !strings.Contains(text, strings.TrimPrefix(name, "no ")) {
			t.Errorf("%s: %s", name, text)
		}
	}
	if n := sent(); n != 0 {
		t.Fatalf("%d mails went out", n)
	}

	// A hundred in one call, without a question.
	var b batch
	if text, failed := c.mail("send_mails", hundred("Noor"), &b); failed || b.ID == "" || b.Total != 100 {
		t.Fatalf("a hundred: %s", text)
	}
	if b = follow(b); b.Status != "done" || b.Count["sent"] != 100 || b.Mails[7].Subject != "Offer for Noor 7" || b.Mails[7].To[0] != "p7@example.com" {
		t.Errorf("a hundred: %+v", b)
	}
	before := sent() // two in one millisecond are one in the list of the demo
	if before < 50 {
		t.Errorf("%d mails sent", before)
	}

	// The next hundred in this hour are one question, that shows every one of them.
	var ask agent.Request
	if text, failed := c.mail("send_mails", hundred("Sam"), &ask); failed || ask.Status != "waiting" || len(ask.Mails) != 0 {
		t.Fatalf("asking: %s", text)
	}
	var open []agent.Request
	call(t, ts, "GET", "/v1/agent-requests", nil, &open)
	if len(open) != 1 || len(open[0].Mails) != 100 || open[0].Mails[3].Text != "Dear Sam 3,\n\nHello." {
		t.Fatalf("the question: %+v", open)
	}
	if n := sent(); n != before {
		t.Fatalf("%d mails sent before the yes", n-before)
	}
	var done agent.Request
	if code := call(t, ts, "POST", "/v1/agent-requests/"+ask.ID, map[string]string{"status": "accepted"}, &done); code != 200 || done.Status != "done" {
		t.Fatalf("a yes: %d %+v", code, done)
	}
	var checked struct{ Result batch }
	if text, failed := c.mail("check_request", map[string]any{"request_id": ask.ID}, &checked); failed || checked.Result.ID == "" {
		t.Fatalf("after the yes: %s", text)
	}
	if b = follow(checked.Result); b.Count["sent"] != 100 {
		t.Errorf("after the yes: %+v", b.Count)
	}
}

// A file always asks, and is in the question with its name.
func TestManyMailsWithAFileAsk(t *testing.T) {
	t.Parallel()
	ts, dir, _ := serveMail(t)
	setAgent(t, ts, "full")
	c := startMCP(t, dir)
	file := filepath.Join(t.TempDir(), "offer.txt")
	if err := os.WriteFile(file, []byte("hello"), 0o600); err != nil {
		t.Fatal(err)
	}
	in := map[string]any{"mailbox_id": "mdemo-work", "subject": "Hi", "text": "Hello", "files": []string{file}, "mails": []map[string]any{{"to": "a@example.com"}, {"to": "b@example.com"}}}
	var ask agent.Request
	if text, failed := c.mail("send_mails", in, &ask); failed || ask.Status != "waiting" {
		t.Fatalf("asking: %s", text)
	}
	var open []agent.Request
	call(t, ts, "GET", "/v1/agent-requests", nil, &open)
	if len(open) != 1 || len(open[0].Mails) != 2 || len(open[0].Mails[1].Files) != 1 || open[0].Mails[1].Files[0].Name != "offer.txt" {
		t.Errorf("the question: %+v", open)
	}
	setAgent(t, ts, "read")
	if text, failed := c.mail("send_mails", in, nil); !failed {
		t.Errorf("an agent that only reads: %s", text)
	}
}
