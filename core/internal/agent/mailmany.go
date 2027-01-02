package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/IAMichan/atrium/core/internal/mail"
)

// Sending and reading many mails in one call.

// someText is a list of texts that can also be given as one text.
type someText []string

func (l *someText) UnmarshalJSON(raw []byte) error {
	var one string
	if json.Unmarshal(raw, &one) == nil {
		*l = nil
		if one != "" {
			*l = someText{one}
		}
		return nil
	}
	return json.Unmarshal(raw, (*[]string)(l))
}

// oneOfMany is one mail of send_mails. What it leaves out comes from the call.
type oneOfMany struct {
	To      someText       `json:"to"`
	Cc      someText       `json:"cc"`
	Bcc     someText       `json:"bcc"`
	Subject string         `json:"subject"`
	Text    string         `json:"text"`
	ReplyTo string         `json:"reply_to_id"`
	Attach  someText       `json:"files"`
	Fields  map[string]any `json:"fields"`
}

var manyProps = props{
	"mailbox_id": typed("string", mailboxHelp+" All mails are sent from this one."),
	"mails": map[string]any{
		"type": "array", "minItems": 1, "maxItems": mail.MaxBatch, "description": fmt.Sprintf("1 to %d mails.", mail.MaxBatch),
		"items": object([]string{"to"}, props{
			"to":          listOf("string", "Email addresses. They see each other; give everybody a mail of their own to avoid that."),
			"cc":          listOf("string", "Email addresses."),
			"bcc":         listOf("string", "Email addresses."),
			"subject":     typed("string", "Only when it differs from the shared subject."),
			"text":        typed("string", "Only when it differs from the shared text."),
			"fields":      map[string]any{"type": "object", "description": "Values for {{name}} in the subject and the text, such as {\"name\": \"Noor\"}.", "additionalProperties": map[string]any{"type": []string{"string", "number"}}},
			"files":       listOf("string", "Full paths of files only for this mail, besides the shared ones."),
			"reply_to_id": typed("string", "The id of the message this answers. Not for a web mailbox."),
		}),
	},
	"subject":       typed("string", "The shared subject. {{name}} takes the value from fields of each mail."),
	"text":          typed("string", "The shared text, plain. {{name}} takes the value from fields of each mail."),
	"files":         listOf("string", "Full paths of files that go along with every mail. Only files that the user asked to send."),
	"send_at":       typed("string", "Leave it out to send now. "+whenHelp),
	"pause_seconds": typed("integer", "Extra time between two mails, 0 to 600. Default 0."),
	"remind_days":   remindProp,
}

var manyTools = []tool{
	extraTool("send_mails", "Send many mails",
		fmt.Sprintf("Sends up to %d mails in one call, each to its own people. Always use this instead of send_mail again and again. Only when the user asked for it. Give what they share once, in subject, text and files, and what differs in each mail. Every mail is checked first: with a mistake in one, nothing goes out. They go out one after another in the background, so the answer comes at once with a batch_id: follow it with check_sent_mails, and never send the same mails again. When the user has to agree first there is one question for all of them, and a request with status \"waiting\" comes back: after the yes check_request has the batch_id. With files, or with more than 100 mails in an hour, the user is always asked. The signature of the user is added by itself.", mail.MaxBatch),
		object([]string{"mailbox_id", "mails"}, manyProps), hints(false, true), sendMails),
	extraTool("check_sent_mails", "Check many sent mails",
		"How far the mails of send_mails are, with the state of each one: waiting, sending, sent, failed (nothing was sent; \"error\" says why), unsure (it may have been sent: let the user look in the sent mail, never send it again yourself), cancelled, or left (it left the outbox, so it was sent or cancelled from another computer). A failed mail can go again with change_planned_mail, send_now and its id. Waits up to 20 seconds for a change while they are on their way. A mail from a web mailbox takes up to a minute, so do not ask all the time.",
		object([]string{"batch_id"}, props{"batch_id": typed("string", "The batch_id from send_mails or check_request.")}), hints(true, false),
		func(ctx context.Context, c *client, in extraInput) (any, error) {
			id, err := needID("batch_id", in.BatchID)
			if err != nil {
				return nil, err
			}
			return followBatch(ctx, c, id)
		}),
}

// batchWait is how long check_sent_mails waits for the next mail, and batchStep how often it looks.
const (
	batchWait = 20 * time.Second
	batchStep = 2 * time.Second
)

func followBatch(ctx context.Context, c *client, id string) (any, error) {
	until, first := time.Now().Add(batchWait), ""
	for {
		out, err := c.call(ctx, "GET", "/mail/batches/"+id, nil)
		m, _ := out.(map[string]any)
		if err != nil || m["status"] != "sending" {
			return out, err
		}
		now := printJSON(m["count"], "")
		if first == "" {
			first = now
		}
		if now != first || time.Now().After(until) {
			return out, nil
		}
		select {
		case <-ctx.Done():
			return out, nil
		case <-time.After(batchStep):
		}
	}
}

var placeholder = regexp.MustCompile(`\{\{\s*([^{}]{1,60}?)\s*\}\}`)

// fillIn puts the fields of a mail in a text. One without a value stops everything: nobody wants to get
// "Dear {{name}}".
func fillIn(text string, fields map[string]any) (string, error) {
	var missing string
	out := placeholder.ReplaceAllStringFunc(text, func(hit string) string {
		name := placeholder.FindStringSubmatch(hit)[1]
		switch v := fields[name].(type) {
		case string:
			return v
		case float64:
			return printJSON(v, "")
		}
		missing = name
		return hit
	})
	if missing != "" {
		return "", fmt.Errorf("there is no value for {{%s}} in fields", missing)
	}
	return out, nil
}

func sendMails(ctx context.Context, c *client, in extraInput) (any, error) {
	if len(in.Mails) == 0 || len(in.Mails) > mail.MaxBatch {
		return nil, fmt.Errorf("give 1 to %d mails in one call", mail.MaxBatch)
	}
	body := struct {
		MailboxID string            `json:"mailbox_id"`
		SendAt    int64             `json:"send_at,omitempty"`
		Pause     int               `json:"pause_seconds,omitempty"`
		Mails     []mail.Outgoing   `json:"mails"`
		Files     []mail.OutputFile `json:"files,omitempty"`
	}{MailboxID: in.MailboxID, Pause: in.Pause}
	if in.SendAt != "" {
		at, err := parseWhen(in.SendAt, time.Now())
		if err != nil {
			return nil, err
		}
		body.SendAt = at.UnixMilli()
	}
	shared, err := mailInput{Attach: in.Attach}.attached(c)
	if err != nil {
		return nil, err
	}
	body.Files = shared.Files
	for i, m := range in.Mails {
		wrong := func(err error) error { return fmt.Errorf("mail %d: %w. Nothing was sent", i+1, err) }
		if len(m.To)+len(m.Cc)+len(m.Bcc) == 0 {
			return nil, wrong(errors.New("it has nobody in to"))
		}
		one := mailInput{MailboxID: in.MailboxID, To: m.To, Cc: m.Cc, Bcc: m.Bcc, Subject: m.Subject, Text: m.Text, ReplyTo: m.ReplyTo, Attach: m.Attach, Remind: in.Remind}
		if one.Subject == "" {
			one.Subject = in.Subject
		}
		if strings.TrimSpace(one.Text) == "" {
			one.Text = in.Text
		}
		if one.Subject, err = fillIn(one.Subject, m.Fields); err != nil {
			return nil, wrong(err)
		}
		if one.Text, err = fillIn(one.Text, m.Fields); err != nil {
			return nil, wrong(err)
		}
		if strings.TrimSpace(one.Text) == "" {
			return nil, wrong(errors.New("it has no text"))
		}
		out, err := one.attached(c)
		if err != nil {
			return nil, wrong(err)
		}
		body.Mails = append(body.Mails, out)
	}
	return c.call(ctx, "POST", "/mail/batches", body)
}

const (
	// maxReads is how many mails go in one answer, and maxReadText how many bytes of text together.
	maxReads    = 100
	maxReadText = 400_000
	// The call itself ends after mailLimit. Before that no new mail is started, and the ones that are
	// still being read are left for the next call, so that what is read is never lost.
	readStarts = 45 * time.Second
	readEnds   = mailLimit - 7*time.Second
)

// readMails gets the text of several mails. One that does not work does not hold up the others, and what
// there is no time or room for is named.
func readMails(ctx context.Context, c *client, ids []string) (any, error) {
	if len(ids) == 0 || len(ids) > maxReads {
		return nil, fmt.Errorf("give 1 to %d ids", maxReads)
	}
	began := time.Now()
	limited, cancel := context.WithTimeout(ctx, readEnds)
	defer cancel()
	out := make([]any, len(ids))
	var wg sync.WaitGroup
	turn := make(chan struct{}, readsAtOnce)
	first := make(map[string]int, len(ids))
	for i, id := range ids {
		if _, seen := first[id]; seen {
			continue
		}
		first[id] = i
		wg.Go(func() {
			turn <- struct{}{}
			defer func() { <-turn }()
			if time.Since(began) > readStarts {
				return
			}
			m, err := c.call(limited, "GET", "/mail/messages/"+url.PathEscape(id), nil)
			if err != nil && limited.Err() != nil {
				return
			}
			if err != nil {
				m = map[string]any{"id": id, "error": err.Error()}
			}
			out[i] = m
		})
	}
	wg.Wait()
	mails, left, size := []any{}, []string{}, 0
	for i, id := range ids {
		m := out[first[id]]
		if one, ok := m.(map[string]any); ok && first[id] == i {
			text, _ := one["text"].(string)
			if size += len(text); size > maxReadText && len(mails) > 0 {
				m, out[i] = nil, nil
			}
		}
		if m == nil {
			if first[id] == i {
				left = append(left, id)
			}
			continue
		}
		mails = append(mails, m)
	}
	if len(left) > 0 {
		return map[string]any{"mails": mails, "not_read": left}, nil
	}
	return map[string]any{"mails": mails}, nil
}
