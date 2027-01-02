package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/IAMichan/atrium/core/internal/agent"
	"github.com/IAMichan/atrium/core/internal/mail"
)

// Many mails of an agent in one call, see mail.SendMany.

// maxBatchFiles is for the files of all mails together. Every mail keeps its own copy until it went.
const maxBatchFiles = 250 << 20

// maxPause keeps a batch within a day.
const maxPause = 10 * time.Minute

// manyMails is what an agent sends along, and what waits for the yes of the person.
type manyMails struct {
	MailboxID string            `json:"mailbox_id"`
	SendAt    int64             `json:"send_at"`
	Pause     int               `json:"pause_seconds"`
	Mails     []mail.Outgoing   `json:"mails"`
	Files     []mail.OutputFile `json:"files"` // these go along with every one of them
}

// agentSendMany checks every mail before the first one goes: a mistake in one stops them all.
func (s *Server) agentSendMany(w http.ResponseWriter, r *http.Request) (any, error) {
	var in manyMails
	if err := decodeLarge(w, r, &in); err != nil {
		return nil, err
	}
	ctx := r.Context()
	switch {
	case len(in.Mails) == 0 || len(in.Mails) > mail.MaxBatch:
		return nil, badRequest(fmt.Sprintf("Give 1 to %d mails in one call", mail.MaxBatch))
	case in.SendAt != 0 && in.SendAt <= time.Now().UnixMilli():
		return nil, badRequest("Give a send_at in the future, or leave it out to send now")
	case in.Pause < 0 || time.Duration(in.Pause)*time.Second > maxPause:
		return nil, badRequest("The pause between two mails is at most 600 seconds")
	}
	var box mail.Mailbox
	size, seen := 0, map[string]int{}
	for i, out := range in.Mails {
		wrong := func(err error) error {
			to := ""
			if len(out.To) > 0 {
				to = " to " + out.To[0].Email
			}
			return badRequest(fmt.Sprintf("Mail %d%s: %s. Nothing was sent", i+1, to, strings.TrimSuffix(err.Error(), ".")))
		}
		if out.MailboxID != "" && out.MailboxID != in.MailboxID {
			return nil, wrong(badRequest("all mails of one call go out from the same mailbox"))
		}
		out.MailboxID = in.MailboxID
		out.Files = append(out.Files[:len(out.Files):len(out.Files)], in.Files...)
		checked, from, err := s.checkAgentMail(ctx, out, false)
		if err != nil {
			return nil, wrong(err)
		}
		if strings.TrimSpace(checked.Subject+checked.Text) == "" {
			return nil, wrong(badRequest("there is no subject and no text"))
		}
		if checked, err = s.finished(ctx, checked, from, false); err != nil {
			return nil, wrong(err)
		}
		// The same mail twice is a mistake in a list, and cannot be taken back.
		same, _ := json.Marshal([]any{checked.To, checked.Cc, checked.Bcc, checked.Subject, checked.Text})
		if first, twice := seen[string(same)]; twice {
			return nil, wrong(badRequest(fmt.Sprintf("it is the same as mail %d", first+1)))
		}
		seen[string(same)] = i
		for _, f := range checked.Files {
			size += len(f.Data)
		}
		box, in.Mails[i] = from, checked
	}
	if size > maxBatchFiles {
		return nil, badRequest("The files of all mails together are larger than 250 MB. Send fewer mails in one call, or a link instead of the file")
	}
	alone := s.Agent.MailLevel() == agent.MailFull && size == 0
	if alone && s.mailSent.take(time.Now(), len(in.Mails)) {
		return s.sendMany(ctx, in, box)
	}
	ask, err := s.askToSend(ctx, in.Mails[0], box)
	if err != nil {
		return nil, err
	}
	ask.Action, ask.Mail, ask.MailFiles, ask.Send = agent.ActionMailSendMany, nil, nil, nil
	ask.SendAt, ask.Pause, ask.SendMany = in.SendAt, in.Pause, in.Mails
	for _, out := range in.Mails {
		one := agent.ManyMail{To: out.To, Cc: out.Cc, Bcc: out.Bcc, Subject: out.Subject, Text: out.Text, RemindDays: out.RemindDays}
		for _, f := range out.Files {
			one.Files = append(one.Files, mail.PlannedFile{Name: f.Name, Type: f.Type, Size: int64(len(f.Data))})
		}
		ask.Mails = append(ask.Mails, one)
	}
	asked, err := s.agentRequests.Add(ask)
	if err != nil {
		return nil, badRequest(sentence(err.Error()))
	}
	return short(asked), nil
}

// short leaves out the texts of many mails, which the agent wrote itself.
func short(r agent.Request) agent.Request {
	r.Mails = nil
	return r
}

func (s *Server) sendMany(ctx context.Context, in manyMails, box mail.Mailbox) (map[string]any, error) {
	// An agent that stops waiting does not stop halfway.
	b, err := s.Mail.SendMany(context.WithoutCancel(ctx), in.Mails, in.SendAt, time.Duration(in.Pause)*time.Second)
	if err != nil {
		return nil, err
	}
	out := batchShown(b)
	if box.Kind == mail.KindWeb {
		out["note"] = "They go out one after another from the page of the mailbox, which takes up to a minute for each. Atrium has to stay open for that. Follow it with check_sent_mails"
	} else {
		out["note"] = "They go out one after another. Follow it with check_sent_mails"
	}
	return out, nil
}

// batchShown counts the mails by what happened to them.
func batchShown(b *mail.Batch) map[string]any {
	count := map[string]int{}
	for _, m := range b.Mails {
		count[m.State]++
	}
	status := "done"
	if count[mail.OutWaiting]+count[mail.OutSending] > 0 {
		status = "sending"
	}
	return map[string]any{"batch_id": b.ID, "status": status, "total": len(b.Mails), "count": count, "mails": b.Mails}
}

func (s *Server) agentBatch(_ http.ResponseWriter, r *http.Request) (any, error) {
	b, err := s.Mail.Batch(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	return batchShown(b), nil
}

// agreedMany sends what the person agreed to and keeps for the agent which batch it became.
func (s *Server) agreedMany(ctx context.Context, ask agent.Request) (json.RawMessage, error) {
	box, err := s.Mail.Mailbox(ctx, ask.MailboxID)
	if err != nil {
		return nil, err
	}
	out, err := s.sendMany(ctx, manyMails{MailboxID: box.ID, SendAt: ask.SendAt, Pause: ask.Pause, Mails: ask.SendMany}, box)
	if err != nil {
		return nil, err
	}
	return json.Marshal(out)
}
