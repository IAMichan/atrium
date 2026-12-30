package push

import (
	"context"
	"slices"
	"strings"
	"time"
)

// takesReads says whether a browser can be told that a chat was read. Its page has to know about it.
// Safari takes the permission away from a page that gets something and shows nothing, and Firefox stops
// delivering after some of those. They get recent reads with the next visible notification.
func (d Device) takesReads() bool {
	u, err := d.check()
	return d.Reads && err == nil && !strings.HasSuffix(u.Hostname(), ".apple.com") && !strings.HasSuffix(u.Hostname(), ".mozilla.com")
}

// Read hears that a chat has nothing unread (store.OnRead), and takes its notifications away in the
// browsers that got them. It is called often, so it only looks at what was told.
func (s *Service) Read(chatID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.dropUnread(chatID)
	if order := s.told[chatID]; order != 0 {
		delete(s.told, chatID)
		s.clears(order)
		s.queue(chatID).read = order
	}
}

// clears remembers what can go with the next notification, in a browser that takes no Read. With mu held.
func (s *Service) clears(batch int64) {
	s.cleared = append(s.cleared, batch)
	s.cleared = s.cleared[max(0, len(s.cleared)-64):]
}

// dropUnread drops pending messages but keeps calls that are still ringing. With mu held.
func (s *Service) dropUnread(id string) {
	if q := s.waiting[id]; q != nil {
		q.list = slices.DeleteFunc(q.list, func(w *waiting) bool { return w.unread })
	}
}

func (s *Service) tellRead(chatID string, order int64) {
	ctx, cancel := context.WithTimeout(s.ctx, time.Minute)
	defer cancel()
	list, err := s.devices(ctx)
	if err != nil || len(list) == 0 {
		return
	}
	s.toAll(ctx, list, func(d Device) []note {
		if !d.takesReads() {
			return nil
		}
		return []note{{Chat: chatID, Read: true, Batch: order}}
	}).Wait()
}

// toldMail is a notification of mail that can still be on a screen.
type toldMail struct {
	topic string
	ids   []string // the unread ones that it was about
	batch int64
}

// maxToldMails is how many of those are remembered.
const maxToldMails = 100

// tellsMail remembers a notification of mail, so that it can go once all of it was read. It takes the
// place of the one before with the same topic, as on the screen. It gives its batch, or 0 when it stays.
func (s *Service) tellsMail(topic string, ids []string) (batch int64) {
	s.mu.Lock()
	s.mails = slices.DeleteFunc(s.mails, func(m *toldMail) bool { return m.topic == topic })
	if len(ids) > 0 && s.Unread != nil {
		s.order++
		batch = s.order
		s.mails = append(s.mails, &toldMail{topic, ids, batch})
		s.mails = s.mails[max(0, len(s.mails)-maxToldMails):]
	}
	s.mu.Unlock()
	s.MailChanged() // it can have been read just before this
	return batch
}

// MailChanged hears that mail may have been read, moved or removed (mail.OnChange). It is called often,
// so it only looks when something was told, and once for changes that come together.
func (s *Service) MailChanged() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.mails) == 0 || s.looking {
		return
	}
	s.looking = true
	time.AfterFunc(settle, s.tellMailRead)
}

func (s *Service) tellMailRead() {
	s.mu.Lock()
	s.looking = false
	told := slices.Clone(s.mails)
	s.mu.Unlock()
	if s.ctx.Err() != nil || !s.On() || s.MailOn != nil && !s.MailOn() {
		return
	}
	ctx, cancel := context.WithTimeout(s.ctx, time.Minute)
	defer cancel()
	var ids []string
	for _, m := range told {
		ids = append(ids, m.ids...)
	}
	left, err := s.Unread(ctx, ids)
	if err != nil {
		return
	}
	unread := make(map[string]bool, len(left))
	for _, id := range left {
		unread[id] = true
	}
	told = slices.DeleteFunc(told, func(m *toldMail) bool {
		return slices.ContainsFunc(m.ids, func(id string) bool { return unread[id] })
	})
	if len(told) == 0 {
		return
	}
	devices, err := s.devices(ctx)
	if err != nil {
		return
	}
	for _, m := range told {
		s.mu.Lock()
		at := slices.Index(s.mails, m) // a newer one can have taken its place
		if at >= 0 {
			s.mails = slices.Delete(s.mails, at, at+1)
			s.clears(m.batch)
		}
		s.mu.Unlock()
		if at < 0 {
			continue
		}
		s.toAll(ctx, devices, func(d Device) []note {
			if !d.Mail || !d.takesReads() {
				return nil
			}
			return []note{{Mail: m.topic, Read: true}}
		})
	}
}
