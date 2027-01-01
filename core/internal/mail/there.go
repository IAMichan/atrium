package mail

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"time"
)

// This is how a computer asks an always-on Atrium about the mailboxes that are there: by the name of a
// method and its arguments. It goes over the sealed connection between the computers of one person.

// asked are the methods that can be asked, and nothing else can.
var asked = map[string]bool{}

func init() {
	for _, name := range []string{
		"Mailboxes", "Update", "Remove", "Drop", "Reconnect", "Add", "Arrange", "RenewSignIn", "HoldBoxes", "HoldOutlook", "StartBoxes",
		"Folders", "NewFolder", "RenameFolder", "CheckRemoval", "RemoveFolder",
		"List", "Refresh", "Older", "SearchServers", "Files", "Overview", "Newsletters", "Snoozed", "FollowUps", "Outbox", "RuleLog",
		"Get", "File", "EditHTML", "Glance", "Insight", "SetFine", "Invite", "AnswerInvite", "Conversation", "Leave", "PlanLeave", "Opened", "Junk",
		"Mark", "Move", "Snooze", "Unsnooze", "Unread", "Follow", "Refollow", "Unfollow",
		"Send", "SaveDraft", "ReplaceDraft", "Schedule", "Prepare", "TakeForward",
		"OutboxItem", "ChangePlanned", "CancelPlanned", "SendPlanned", "PlannedData",
		"PlacedRules", "CheckRule", "TryRule", "KeepRule", "RemoveRule", "OrderRules", "UndoRules",
		"Templates", "KeepTemplate", "RemoveTemplate", "FillTemplate", "Scored", "Person",
		"Signature", "SetSignature", "EditSignature", "FormattedSignature", "PlainSignature", "SetSignaturePicture",
		"SignatureFromSent", "SignatureFromMail", "FindSignature",
	} {
		asked[name] = true
	}
}

// Ask is one question.
type Ask struct {
	Method string            `json:"method"`
	Args   []json.RawMessage `json:"args"`
	// Within are the mailboxes that an agent may reach; without it there is no limit.
	Within *[]string `json:"within,omitempty"`
	// Offset is the time zone of the person, in seconds east of UTC.
	Offset int `json:"offset"`
}

// Reply is the answer. Results can be there together with an error, as in Go.
type Reply struct {
	Results []json.RawMessage `json:"results,omitempty"`
	Code    string            `json:"code,omitempty"`
	Message string            `json:"message,omitempty"`
}

// --- what goes over the line -----------------------------------------------------------------------

// These have parts that the app never gets, and that the other computer needs.
type (
	wireMessage struct {
		Message
		HTML      string       `json:"html,omitempty"`
		Inside    []Attachment `json:"inside,omitempty"`
		MessageID string       `json:"message_id,omitempty"`
		Refs      []string     `json:"refs,omitempty"`
		InReplyTo string       `json:"in_reply_to,omitempty"`
	}
	wireOutgoing struct {
		Outgoing
		Thread *thread `json:"thread,omitempty"`
	}
	wirePatch struct {
		SendAt    *int64        `json:"send_at,omitempty"`
		Mail      *wireOutgoing `json:"mail,omitempty"`
		KeepFiles *[]int        `json:"keep_files,omitempty"`
		Rev       int64         `json:"rev,omitempty"`
		Review    bool          `json:"review,omitempty"`
	}
	wireSignature struct {
		Signature
		HTML string `json:"html,omitempty"`
	}
)

func toWire(v any) any {
	switch x := v.(type) {
	case *Message:
		if x == nil {
			return nil
		}
		return wireMessage{*x, x.html, x.inside, x.messageID, x.references, x.inReplyTo}
	case Outgoing:
		return wireOutgoing{x, x.thread}
	case PlannedPatch:
		w := wirePatch{x.SendAt, nil, x.KeepFiles, x.Rev, x.Review}
		if x.Mail != nil {
			w.Mail = &wireOutgoing{*x.Mail, x.Mail.thread}
		}
		return w
	case Signature:
		return wireSignature{x, x.HTML}
	}
	return v
}

// place puts a message in the list where it was there.
func (m *Message) place() {
	if m.sort = m.Date; m.ReturnedAt != 0 {
		m.sort = m.ReturnedAt
	}
}

// fromWire reads into a pointer.
func fromWire(raw []byte, into any) error {
	switch x := into.(type) {
	case **Message:
		var w *wireMessage
		if err := json.Unmarshal(raw, &w); err != nil || w == nil {
			return err
		}
		m := w.Message
		m.html, m.inside, m.messageID, m.references, m.inReplyTo, m.hasBody, m.headed = w.HTML, w.Inside, w.MessageID, w.Refs, w.InReplyTo, true, true
		m.place()
		*x = &m
		return nil
	case *Outgoing:
		var w wireOutgoing
		err := json.Unmarshal(raw, &w)
		*x = w.Outgoing
		x.thread = w.Thread
		return err
	case *PlannedPatch:
		var w wirePatch
		if err := json.Unmarshal(raw, &w); err != nil {
			return err
		}
		*x = PlannedPatch{SendAt: w.SendAt, KeepFiles: w.KeepFiles, Rev: w.Rev, Review: w.Review}
		if w.Mail != nil {
			x.Mail = &w.Mail.Outgoing
			x.Mail.thread = w.Mail.Thread
		}
		return nil
	case *Signature:
		var w wireSignature
		err := json.Unmarshal(raw, &w)
		*x = w.Signature
		x.HTML = w.HTML
		return err
	}
	return json.Unmarshal(raw, into)
}

// --- errors ----------------------------------------------------------------------------------------

var errorCodes = []struct {
	code string
	err  error
}{{"unsure", errUnsure}, {"not_found", ErrNotFound}, {"web", ErrWeb}, {"password", ErrPassword}, {"duplicate", ErrDuplicate}, {"offline", ErrOffline}}

// errThere is an error of the other side, in its words.
type errThere struct {
	message string
	is      error
}

func (e *errThere) Error() string { return e.message }
func (e *errThere) Unwrap() error { return e.is }

func codeOf(err error) (code, message string) {
	var wrong *Invalid
	for _, c := range errorCodes {
		if errors.Is(err, c.err) {
			return c.code, err.Error()
		}
	}
	switch {
	case errors.As(err, &wrong):
		return "invalid", err.Error()
	case isMissingSecret(err):
		return "password", ErrPassword.Error()
	}
	return "failed", sentence(err)
}

func errorOf(code, message string) error {
	switch code {
	case "":
		return nil
	case "invalid":
		return &Invalid{message}
	case "unsure":
		return &doubt{message}
	}
	for _, c := range errorCodes {
		if c.code == code {
			if message == c.err.Error() {
				return c.err
			}
			return &errThere{message, c.err}
		}
	}
	return errors.New(message)
}

// --- answering -------------------------------------------------------------------------------------

var (
	contextType = reflect.TypeFor[context.Context]()
	errorType   = reflect.TypeFor[error]()
)

// Answer does what another computer of the person asks.
func (s *Service) Answer(ctx context.Context, a Ask) (*Reply, error) {
	if !s.server || !asked[a.Method] {
		return nil, ErrNotFound
	}
	fn := reflect.ValueOf(s).MethodByName(a.Method)
	if !fn.IsValid() {
		return nil, ErrNotFound
	}
	if a.Offset > -24*3600 && a.Offset < 24*3600 {
		if _, now := time.Now().In(here()).Zone(); now != a.Offset {
			s.SetZone(time.FixedZone("", a.Offset))
		}
	}
	if a.Within != nil {
		ctx = Within(ctx, append([]string{}, *a.Within...))
	}
	t := fn.Type()
	in := []reflect.Value{reflect.ValueOf(ctx)}
	if t.NumIn() != len(a.Args)+1 || t.In(0) != contextType {
		return nil, invalid("Both computers need the same version of Atrium for this")
	}
	for i, raw := range a.Args {
		v := reflect.New(t.In(i + 1))
		if err := fromWire(raw, v.Interface()); err != nil {
			return nil, invalid("Both computers need the same version of Atrium for this")
		}
		in = append(in, v.Elem())
	}
	out := &Reply{}
	for i, v := range fn.Call(in) {
		if t.Out(i) == errorType {
			if err, _ := v.Interface().(error); err != nil {
				out.Code, out.Message = codeOf(err)
			}
			continue
		}
		raw, err := json.Marshal(toWire(v.Interface()))
		if err != nil {
			return nil, err
		}
		out.Results = append(out.Results, raw)
	}
	return out, nil
}

// --- methods that only another computer needs ---------------------------------------------------------

// Junk is InJunk for the id of a message.
func (s *Service) Junk(ctx context.Context, id string) (bool, error) {
	m, err := s.db.message(ctx, id)
	if err != nil {
		return true, err
	}
	return s.InJunk(ctx, &m), nil
}

// PlannedData gives the files of a planned mail.
func (s *Service) PlannedData(ctx context.Context, id string) ([]OutputFile, error) {
	if _, err := s.OutboxItem(ctx, id); err != nil {
		return nil, err
	}
	return s.plannedData(ctx, id)
}

// Placed is a rule with its place in the order.
type Placed struct {
	Rule     Rule `json:"rule"`
	Position int  `json:"position"`
}

// PlacedRules is Rules with the places.
func (s *Service) PlacedRules(ctx context.Context) ([]Placed, error) {
	list, err := s.Rules(ctx)
	out := make([]Placed, len(list))
	for i, r := range list {
		out[i] = Placed{r, r.position}
	}
	return out, err
}

// KeepRule stores a rule with the id and the place that it has on another computer.
func (s *Service) KeepRule(ctx context.Context, p Placed) error {
	r, err := s.CheckRule(ctx, p.Rule)
	if err != nil {
		return err
	}
	if !ownID("r", r.ID) {
		return ErrNotFound
	}
	if _, err = s.db.w.ExecContext(ctx, `INSERT INTO rules (id, mailbox_id, position, enabled, rule) VALUES (?, NULLIF(?, ''), ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET mailbox_id = excluded.mailbox_id, enabled = excluded.enabled, rule = excluded.rule`, r.ID, r.MailboxID, p.Position, r.Enabled, asJSON(r)); err != nil {
		return err
	}
	s.publishRules()
	return nil
}

// KeepTemplate stores a template with the id that it has on another computer.
func (s *Service) KeepTemplate(ctx context.Context, t Template) error {
	t, err := checkTemplate(t)
	if err != nil {
		return err
	}
	if !ownID("t", t.ID) {
		return ErrNotFound
	}
	_, err = s.db.w.ExecContext(ctx, `INSERT OR REPLACE INTO templates (id, name, subject, text) VALUES (?, ?, ?, ?)`, t.ID, t.Name, t.Subject, t.Text)
	return err
}

func ownID(prefix, id string) bool {
	return len(id) == 17 && mailboxID.MatchString("m"+id[1:]) && id[:1] == prefix
}

// ScoredPerson is somebody that Suggest can give, with how likely it is.
type ScoredPerson struct {
	Known Known   `json:"known"`
	Score float64 `json:"score"`
}

// Scored is Suggest with the scores.
func (s *Service) Scored(ctx context.Context, text string, limit int) ([]ScoredPerson, error) {
	list, err := s.Suggest(ctx, text, limit)
	out := make([]ScoredPerson, len(list))
	for i, k := range list {
		out[i] = ScoredPerson{k, k.score}
	}
	return out, err
}
