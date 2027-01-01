package mail

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"path"
	"slices"
	"strings"

	"github.com/IAMichan/atrium/core/internal/scam"
)

// Mail that may be a trick has a mark in the list. What Insight found out about a whole message is
// kept for that. Of a message that nobody looked at yet only its line is checked, which costs little.

// The verdicts on a message.
const (
	verdictCaution = "caution" // it has a warning to look twice
	verdictNone    = "none"    // it has not
	verdictFine    = "fine"    // the person said that it is fine
)

const riskSchema = `
CREATE TABLE IF NOT EXISTS verdicts (
	mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
	key TEXT NOT NULL,
	verdict TEXT NOT NULL,
	PRIMARY KEY (mailbox_id, key)
) WITHOUT ROWID;
DELETE FROM verdicts WHERE NOT EXISTS (SELECT 1 FROM messages x WHERE x.message_id = verdicts.key)
	AND NOT EXISTS (SELECT 1 FROM messages x WHERE 'id:' || x.id = verdicts.key AND verdicts.key LIKE 'id:%')
	AND NOT EXISTS (SELECT 1 FROM web_messages x WHERE x.mailbox_id = verdicts.mailbox_id AND x.key = verdicts.key)
	AND NOT EXISTS (SELECT 1 FROM web_lines x WHERE x.mailbox_id = verdicts.mailbox_id AND x.key = verdicts.key);
`

// verdictKey is how a verdict finds its message. It stays when the message moves to another folder. In
// a web mailbox it is about the whole conversation.
func (m *Message) verdictKey() string {
	if _, key, web := SplitWebID(m.ID); web {
		return key
	}
	return m.key()
}

func (d *db) verdict(ctx context.Context, m *Message) (string, error) {
	var v string
	err := d.r.QueryRowContext(ctx, `SELECT verdict FROM verdicts WHERE mailbox_id = ? AND key = ?`, m.MailboxID, m.verdictKey()).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return v, err
}

// judge keeps what the whole message says, and whether the list has to change for it.
func (s *Service) judge(ctx context.Context, m *Message, caution bool) (changed bool, err error) {
	if Limited(ctx) {
		return false, nil // an agent does not see everything that this depends on
	}
	old, err := s.db.verdict(ctx, m)
	now := verdictNone
	if caution {
		now = verdictCaution
	}
	// Another message of the same conversation does not make the first one good.
	if err != nil || old == now || old == verdictFine || m.Web && old == verdictCaution {
		return false, err
	}
	_, err = s.db.w.ExecContext(ctx, `INSERT INTO verdicts (mailbox_id, key, verdict) VALUES (?, ?, ?)
		ON CONFLICT DO UPDATE SET verdict = excluded.verdict WHERE verdict != 'fine'`, m.MailboxID, m.verdictKey(), now)
	return err == nil && (old != "" || caution), err
}

// SetFine says that a message with warnings is fine, or takes that back.
func (s *Service) SetFine(ctx context.Context, id string, on bool) error {
	m := Message{ID: id, Web: true}
	if box, _, web := SplitWebID(id); web {
		if !reaches(ctx, box) {
			return ErrNotFound
		}
		m.MailboxID, m.FolderID = box, WebPrefix+box
	} else {
		var err error
		if m, err = s.db.message(ctx, id); err != nil {
			return err
		}
	}
	var err error
	if on {
		_, err = s.db.w.ExecContext(ctx, `INSERT INTO verdicts (mailbox_id, key, verdict) VALUES (?, ?, ?)
			ON CONFLICT DO UPDATE SET verdict = excluded.verdict`, m.MailboxID, m.verdictKey(), verdictFine)
	} else {
		// Only what had a warning could be called fine.
		_, err = s.db.w.ExecContext(ctx, `UPDATE verdicts SET verdict = ? WHERE mailbox_id = ? AND key = ?`, verdictCaution, m.MailboxID, m.verdictKey())
	}
	if err != nil {
		return err
	}
	s.publishChanged(m.MailboxID, m.FolderID)
	return nil
}

// lookAhead judges messages that were just downloaded, so that the list warns before one is opened.
func (s *Service) lookAhead(ctx context.Context, list []Message) error {
	var all []error
	for _, l := range list {
		m, err := s.db.message(ctx, l.ID)
		if err != nil || !m.hasBody {
			continue // it went away in the meantime
		}
		if err = s.db.body(ctx, &m); err == nil {
			_, err = s.insight(ctx, &m)
		}
		all = append(all, err)
	}
	return errors.Join(all...)
}

// catchUp judges the newest messages of an inbox that are here already but that nobody judged yet, for
// example from before Atrium gave warnings.
func (s *Service) catchUp(ctx context.Context, mailboxID, folderID string) error {
	rows, err := s.db.r.QueryContext(ctx, `SELECT id FROM (SELECT id, message_id, has_body, sort FROM messages WHERE folder_id = ? ORDER BY sort DESC, id DESC LIMIT ?) x
		WHERE has_body = 1 AND NOT EXISTS (SELECT 1 FROM verdicts v WHERE v.mailbox_id = ? AND v.key = CASE x.message_id WHEN '' THEN 'id:' || x.id ELSE x.message_id END)`,
		folderID, prefetch, mailboxID)
	if err != nil {
		return err
	}
	var list []Message
	for rows.Next() {
		var m Message
		if err = rows.Scan(&m.ID); err != nil {
			break
		}
		list = append(list, m)
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil || len(list) == 0 {
		return err
	}
	return s.lookAhead(ctx, list)
}

// markRisk puts the marks on a page of the list.
func (s *Service) markRisk(ctx context.Context, list []Message) error {
	if len(list) == 0 {
		return nil
	}
	keys := make([]any, len(list))
	for i := range list {
		keys[i] = list[i].verdictKey()
	}
	rows, err := s.db.r.QueryContext(ctx, `SELECT mailbox_id, key, verdict FROM mailboxes b CROSS JOIN verdicts v ON v.mailbox_id = b.id
		WHERE v.key IN (?`+strings.Repeat(", ?", len(keys)-1)+`)`, keys...)
	if err != nil {
		return err
	}
	verdicts := map[[2]string]string{}
	for rows.Next() {
		var box, key, v string
		if err = rows.Scan(&box, &key, &v); err != nil {
			break
		}
		verdicts[[2]string{box, key}] = v
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return err
	}
	boxes, err := s.db.mailboxes(ctx)
	if err != nil {
		return err
	}
	for i := range list {
		m := &list[i]
		switch verdicts[[2]string{m.MailboxID, m.verdictKey()}] {
		case verdictCaution:
			m.Suspicious = true
		case "":
			if slices.ContainsFunc(boxes, func(b Mailbox) bool { return strings.EqualFold(b.Email, m.From.Email) }) {
				continue
			}
			c := inspector{m: &Message{From: m.From, Subject: m.Subject, Text: m.Snippet, List: m.List, Web: m.Web}}
			if !c.hint() {
				continue
			}
			if c.people, err = s.known(ctx); err != nil {
				return err
			}
			c.meet()
			m.Suspicious = c.hint()
		}
	}
	return nil
}

// meet looks up how well the person knows the sender, from the list of people only.
func (c *inspector) meet() {
	if i := slices.IndexFunc(c.people, func(k Known) bool { return strings.EqualFold(k.Email, c.m.From.Email) }); i >= 0 {
		c.received, c.sent = c.people[i].Received, c.people[i].Sent
	}
}

// hint is warnings() for the line of a message in the list: a quick look that leaves out a lot.
func (c inspector) hint() bool {
	domain := domainOf(c.m.From.Email)
	other := addressIn(c.m.From.Name)
	return other != "" && domain != "" && site(domainOf(other)) != site(domain) ||
		domain != "" && scam.Lookalike(domain, nil) != "" || len(c.content()) > 0
}

// content gives the warnings about what a mail says and has with it. Mail is longer than a chat and
// companies really write about accounts and payments, so here more has to be wrong than in a chat.
func (c inspector) content() []Warning {
	out := []Warning{}
	if c.m.List {
		return out // a newsletter about bitcoin is a newsletter
	}
	from, stranger := domainOf(c.m.From.Email), !c.familiar()
	if name := scam.Brand(c.m.From.Name, from); name != "" && stranger && from != "" {
		out = append(out, Warning{WarnBrand, LevelCaution, "The sender uses the name of a well-known company, but " + scam.ShownDomain(from) + " does not look like a domain of that company."})
	}
	for _, w := range scam.Words(c.m.Subject + "\n" + ownWords(c.m.Text)) {
		switch w.Kind {
		case scam.KindBank:
		case scam.KindPressure:
			// A company links to itself. Who does this from a free address, or from a domain that the
			// mail server could not confirm, is no company.
			if !stranger || !freeMail.MatchString(from) && (c.auth == nil || c.verified()) {
				continue
			}
		default:
			if !stranger {
				continue
			}
		}
		out = append(out, Warning{w.Kind, LevelCaution, w.Text})
	}
	for _, a := range c.m.Attachments {
		found := scam.File(a.Name)
		if len(found) > 0 && (found[0].Always || stranger) {
			out = append(out, Warning{found[0].Kind, LevelCaution, found[0].Text})
			break
		}
		if end := strings.ToLower(path.Ext(a.Name)); stranger && (end == ".html" || end == ".htm" || end == ".shtml") {
			out = append(out, Warning{scam.KindFile, LevelCaution, "The file " + a.Name + " is a web page. Criminals use those to show a false page to sign in."})
			break
		}
	}
	return out
}

// trick finds a link that is a trick by itself, whatever its text is.
func (c inspector) trick() (Warning, bool) {
	links := make([]*url.URL, 0, len(c.page.links))
	for _, l := range c.page.links {
		if scam.Lookalike(l.to.Hostname(), nil) == "" { // that is a warning of its own
			links = append(links, l.to)
		}
	}
	for _, w := range scam.Links(links, nil) {
		if w.Always || !c.familiar() {
			return Warning{w.Kind, LevelCaution, w.Text}, true
		}
	}
	return Warning{}, false
}

// ownWords leaves out the older mail that an answer has under it.
func ownWords(text string) string {
	lines := strings.Split(text, "\n")
	return strings.Join(slices.DeleteFunc(lines, func(l string) bool { return strings.HasPrefix(strings.TrimSpace(l), ">") }), "\n")
}
