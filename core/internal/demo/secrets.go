package demo

import (
	"context"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
	"github.com/IAMichan/atrium/core/internal/store"
)

// secretReply lets the people of the demo use secrets too: they answer a question for their key, and a
// secret with one of their own. It says whether the text was one of Atrium.
func (s *Sim) secretReply(ch *model.Chat, text string) bool {
	w, ok := secret.Read(text)
	if !ok || ch.Kind != "dm" || ch.Blocked {
		return ok
	}
	fresh, _ := s.secretKeys.LoadOrStore(ch.OtherRemoteID, secret.NewKey())
	key, _ := fresh.(secret.Key)
	reply := ""
	switch w.Kind {
	case secret.KindAsk:
		reply = "You can send me secrets with Atrium now.\n" + secret.Card(key.Public(), false)
	case secret.KindSecret:
		_, from, err := secret.Open([]secret.Key{key}, w)
		if err != nil {
			return true
		}
		line, err := secret.Seal(key, []secret.Public{key.Public(), from}, "DATABASE_URL=postgres://demo:not-a-real-password@localhost/demo\nAPI_KEY=demo_1234567890")
		if err != nil {
			return true
		}
		reply = "Secret message. Only Atrium can open it.\n" + line
	default:
		return true
	}
	s.after(2500*time.Millisecond, func(ctx context.Context) {
		_, _ = s.store.InsertMessage(ctx, store.NewMessage{
			ID: s.nextID(), ChatID: ch.ID, SenderID: ch.OtherRemoteID, SenderName: ch.Title, Text: reply, CountUnread: true,
		})
	})
	return true
}
