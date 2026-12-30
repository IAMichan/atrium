package demo

import (
	"context"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// PinMessage pins right away: there are no others who have to get it.
func (s *Sim) PinMessage(ctx context.Context, ch *model.Chat, msg *model.Message, stay time.Duration) error {
	now := time.Now()
	if stay <= 0 {
		if err := s.store.Unpin(ctx, msg.ID, now.UnixMilli()); err != nil {
			return err
		}
		return s.notice(ctx, ch, "Unpinned a message")
	}
	if err := s.store.SetPin(ctx, msg.ID, now.UnixMilli(), now.Add(stay).UnixMilli(), true); err != nil {
		return err
	}
	return s.notice(ctx, ch, "Pinned a message")
}

func (s *Sim) SendEvent(ctx context.Context, ch *model.Chat, e model.ChatEvent) error {
	n := store.NewMessage{}
	n.SetEvent(e)
	_, err := s.send(ctx, ch, model.Outgoing{}, n)
	return err
}
