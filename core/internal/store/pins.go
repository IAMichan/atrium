package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"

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

// SetEvent replaces the event in a message, for when who sent it changed or canceled it.
func (s *Store) SetEvent(ctx context.Context, messageID string, e model.ChatEvent) error {
	extra := NewMessage{Event: &e}.extraJSON()
	// json_patch would keep what is gone from the event, such as its place.
	res, err := s.w.ExecContext(ctx, `
		UPDATE messages SET kind = 'event', text = ?2, html = '', extra = CASE WHEN extra = '' THEN ?3
			ELSE json_set(extra, '$.event', json_extract(?3, '$.event')) END
		WHERE id = ?1 AND deleted = 0`, messageID, e.Name, extra)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return errors.Join(err, ErrNotFound)
	}
	_, err = s.emitMessage(ctx, messageID)
	return err
}

// SetMemberTag notes what somebody says to be in a group; an empty tag takes it away. News that is older
// than what is known does nothing. changed says whether the tag is another one now.
func (s *Store) SetMemberTag(ctx context.Context, chatID, personID, tag string, at int64) (changed bool, err error) {
	var was string
	var since int64
	err = s.w.QueryRowContext(ctx, `SELECT tag, at FROM member_tags WHERE chat_id = ? AND person_id = ?`, chatID, personID).Scan(&was, &since)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	if since > at || was == tag {
		return false, nil
	}
	// An empty one stays, so that an older message does not bring the tag of before back.
	_, err = s.w.ExecContext(ctx, `INSERT INTO member_tags (chat_id, person_id, tag, at) VALUES (?, ?, ?, ?)
		ON CONFLICT (chat_id, person_id) DO UPDATE SET tag = excluded.tag, at = excluded.at`, chatID, personID, tag, at)
	return err == nil, err
}

// MemberTags has the tags of a group by person.
func (s *Store) MemberTags(ctx context.Context, chatID string) (map[string]string, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT person_id, tag FROM member_tags WHERE chat_id = ? AND tag <> ''`, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, tag string
		if err = rows.Scan(&id, &tag); err != nil {
			return nil, err
		}
		out[id] = tag
	}
	return out, rows.Err()
}

// VisibleGroups gives those of these rooms that are groups in the list of chats, the last used first.
func (s *Store) VisibleGroups(ctx context.Context, roomIDs []string) ([]*model.Chat, error) {
	out := []*model.Chat{}
	for part := range slices.Chunk(roomIDs, 500) {
		found, err := s.queryChats(ctx, s.r, chatSelect+` WHERE c.hidden = 0 AND c.kind = 'group' AND `+notLocked+
			` AND c.room_id IN (`+placeholders(len(part))+`)`, anySlice(part)...)
		if err != nil {
			return nil, err
		}
		out = append(out, found...)
	}
	slices.SortFunc(out, func(a, b *model.Chat) int { return int(b.LastActivityAt - a.LastActivityAt) })
	return out, nil
}
