package store

import (
	"context"
	"database/sql"

	"github.com/IAMichan/atrium/core/internal/model"
)

// SetPin notes that a message is pinned for everyone in its chat, from at until until. exact says that
// the network told how long; without it the time that was told before for the same pin stays.
func (s *Store) SetPin(ctx context.Context, messageID string, at, until int64, exact bool) error {
	res, err := s.w.ExecContext(ctx, `
		INSERT INTO message_pins (message_id, chat_id, at, until)
		SELECT id, chat_id, ?2, ?3 FROM messages WHERE id = ?1 AND deleted = 0
		ON CONFLICT (message_id) DO UPDATE SET at = excluded.at,
			until = CASE WHEN ?4 OR excluded.at <> message_pins.at THEN excluded.until ELSE message_pins.until END
		WHERE excluded.at >= message_pins.at`, messageID, at, until, exact)
	return s.afterPin(ctx, messageID, res, err)
}

// Unpin takes a pin away. An unpin that is older than the pin says nothing about it.
func (s *Store) Unpin(ctx context.Context, messageID string, at int64) error {
	res, err := s.w.ExecContext(ctx, `DELETE FROM message_pins WHERE message_id = ? AND at <= ?`, messageID, at)
	return s.afterPin(ctx, messageID, res, err)
}

func (s *Store) afterPin(ctx context.Context, messageID string, res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err
	}
	_, err = s.emitMessage(ctx, messageID)
	return err
}

// Pins lists the messages that are pinned in a chat, the last one first.
func (s *Store) Pins(ctx context.Context, chatID string) ([]*model.Message, error) {
	return s.queryMessages(ctx, msgSelect+` JOIN message_pins mp ON mp.message_id = m.id
		WHERE mp.chat_id = ? AND mp.until > ? AND m.deleted = 0 ORDER BY mp.at DESC, m.rowid DESC LIMIT 50`, chatID, now())
}
