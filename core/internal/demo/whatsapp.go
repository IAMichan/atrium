package demo

import (
	"context"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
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
