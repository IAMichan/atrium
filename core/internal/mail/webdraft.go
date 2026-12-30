package mail

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
	"sync"
)

// The drafts of a web mailbox. Its page lists conversations, so the draft of an answer has the key of the
// mail that it answers. In the folder with drafts the id says that it is about the draft.

// draftMark is that end of the id, in the form of webPart.
const draftMark = "~dddddddddddddddd"

func webDraftID(mailboxID, key string) string { return WebID(mailboxID, key) + draftMark }

func isWebDraft(id string) bool {
	return strings.HasPrefix(id, WebPrefix) && strings.HasSuffix(id, draftMark)
}

// talkID is how the conversation of an id is kept: a draft is on its own.
func talkID(id string) string {
	boxID, key, _ := SplitWebID(id)
	if isWebDraft(id) {
		return webDraftID(boxID, key)
	}
	return WebID(boxID, key)
}

func nearDrafts() *Near { return &Near{Folder: RoleDrafts} }

// writtenIn says who a draft is from. Its page only shows that when there is a choice.
func (m *webMessage) writtenIn(box *Mailbox) {
	if m.From.Email == "" {
		m.From = Address{m.From.Name, box.Email}
	}
}

// lineOf is what the lists know of the conversation or the draft of an id. It is empty when that is nothing.
func (d *db) lineOf(ctx context.Context, id string) (*webLine, error) {
	boxID, key, _ := SplitWebID(id)
	if !isWebDraft(id) {
		line, err := d.webLine(ctx, boxID, key)
		return cmp.Or(line, &webLine{}), err
	}
	places, err := d.webPlaces(ctx, RoleDrafts, boxID)
	if err != nil {
		return nil, err
	}
	for _, p := range places {
		l := webLine{folder: p.path}
		err = d.r.QueryRowContext(ctx, `SELECT date, unread, starred FROM web_lines WHERE mailbox_id = ? AND path = ? AND key = ?`, boxID, p.path, key).Scan(&l.date, &l.unread, &l.starred)
		if err == nil {
			return &l, nil
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	return &webLine{}, nil
}

// markWebDrafts gives what a list has of the drafts of web mailboxes the id of a draft. A search can find
// a conversation by any of its mails, so there it has to be nowhere else.
func (d *db) markWebDrafts(ctx context.Context, q Query, list []Message) error {
	if !slices.ContainsFunc(list, func(m Message) bool { return m.Web && m.Folder != "" }) {
		return nil
	}
	places, err := d.webPlaces(ctx, RoleDrafts, "")
	if err != nil || len(places) == 0 {
		return err
	}
	for i := range list {
		m := &list[i]
		if !m.Web || !slices.Contains(places, webPlace{m.MailboxID, m.Folder}) {
			continue
		}
		if q.FolderID == "" && q.Role != RoleDrafts {
			_, key, _ := SplitWebID(m.ID)
			var more bool
			if err = d.r.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM web_lines WHERE mailbox_id = ?1 AND key = ?2 AND path != ?3)
				OR EXISTS (SELECT 1 FROM web_messages WHERE mailbox_id = ?1 AND key = ?2 AND tab != ?4)`, m.MailboxID, key, m.Folder, tabFound).Scan(&more); err != nil {
				return err
			}
			if more {
				continue
			}
		}
		m.ID = talkID(m.ID + draftMark)
	}
	return nil
}

// webSending are the drafts that are going out now, by id.
type webSending struct {
	mu  sync.Mutex
	ids map[string]bool
}

func (w *webSending) start(id string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.ids[id] {
		return false
	}
	if w.ids == nil {
		w.ids = map[string]bool{}
	}
	w.ids[id] = true
	return true
}

func (w *webSending) stop(id string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.ids, id)
}

// SendWebDraft sends a draft from the page of its web mailbox, as it is there. version is of what the
// person read: when it says something else by now it stays where it is, as after every other failure.
func (s *Service) SendWebDraft(ctx context.Context, id, version string) error {
	if !isWebDraft(id) {
		return invalid("Only a draft of Outlook on the web can be sent like this")
	}
	boxID, key, _ := SplitWebID(id)
	box, err := s.db.mailbox(ctx, boxID)
	if err != nil {
		return err
	}
	if box.Kind != KindWeb || key == "" {
		return ErrNotFound
	}
	if box.Provider == ProviderGmailWeb {
		return ErrWeb
	}
	if version == "" {
		return invalid("Open this draft first, to see who gets it. Nothing was sent")
	}
	if !s.sending.start(id) {
		return &doubt{"This draft is being sent already. Look in your sent mail before you try again"}
	}
	defer s.sending.stop(id)
	_, err = s.jobs.Run(ctx, Job{MailboxID: boxID, Action: JobSend, Key: key, Near: nearDrafts(), Draft: true, Version: version})
	// Also when it did not go: it can have changed, and then the next look has to be a new one.
	s.ForgetTalk(boxID, key)
	if err != nil && !MaybeSent(err) {
		return err
	}
	// Who asked can be gone by now, but the lists still have to be right.
	alone := context.WithoutCancel(ctx)
	drafts, problem := s.db.webPlaces(alone, RoleDrafts, boxID)
	if problem != nil {
		s.log.Warn().Err(problem).Str("mailbox", boxID).Msg("The lists were not changed after a draft was sent")
		return err
	}
	if err == nil {
		for _, p := range drafts {
			if _, problem = s.db.w.ExecContext(alone, `DELETE FROM web_lines WHERE mailbox_id = ? AND path = ? AND key = ?`, boxID, p.path, key); problem != nil {
				s.log.Warn().Err(problem).Str("mailbox", boxID).Msg("A draft that was sent is still in the list")
			}
		}
		s.webChanged(boxID)
	}
	if s.ctx != nil {
		go s.readSent(boxID, drafts)
	}
	return err
}

// readSent looks at the sent mail and the drafts again, one after the other: they share a page.
func (s *Service) readSent(mailboxID string, drafts []webPlace) {
	sent, err := s.db.webPlaces(s.ctx, RoleSent, mailboxID)
	if err != nil {
		return
	}
	for _, p := range append(sent, drafts...) {
		// One that was already on its way can have looked before the mail went.
		if r := <-s.readAgain(p.box, p.path, true); r.Shared {
			<-s.readAgain(p.box, p.path, true)
		}
	}
}
