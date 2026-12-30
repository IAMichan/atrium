package store

import (
	"context"
	"errors"
	"strings"
)

// What the connectors write above a forwarded message, as text and as HTML.
const (
	forwardHeader     = "↷ Forwarded message"
	forwardHeaderHTML = "<strong>" + forwardHeader + "</strong><br><blockquote>"
)

// withoutForwardHeader takes the header out of a text and its HTML. False when it is not there:
// the HTML tells it from the same words that somebody typed.
func withoutForwardHeader(text, html string) (string, string, bool) {
	if text == forwardHeader && html == forwardHeader {
		return "", "", true
	}
	body, ok := strings.CutPrefix(text, forwardHeader+"\n")
	inner, okHTML := strings.CutPrefix(html, forwardHeaderHTML)
	if !ok || !okHTML {
		return text, html, false
	}
	return body, strings.TrimSuffix(inner, "</blockquote>"), true
}

// RemoveForwardHeaders takes the header of the connector out of the forwarded messages of a network,
// and says of how many. An earlier version kept it when the message was replaced, for example by the
// HD version of a photo, and then also said that somebody edited it. The search index finds them.
func (s *Store) RemoveForwardHeaders(ctx context.Context, network string) (int, error) {
	rows, err := s.r.QueryContext(ctx, `
		SELECT id, text, html FROM messages
		WHERE rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH '"Forwarded message"')
			AND deleted = 0 AND substr(text, 1, length(?1)) = ?1
			AND (SELECT network FROM chats WHERE chats.id = messages.chat_id) = ?2`, forwardHeader, network)
	if err != nil {
		return 0, err
	}
	type found struct{ id, text, html string }
	var list []found
	for rows.Next() {
		var f found
		if err = rows.Scan(&f.id, &f.text, &f.html); err != nil {
			break
		}
		list = append(list, f)
	}
	rows.Close()
	if err = errors.Join(err, rows.Err()); err != nil {
		return 0, err
	}
	fixed := 0
	for _, f := range list {
		text, html, ok := withoutForwardHeader(f.text, f.html)
		if !ok {
			continue
		}
		done, err := s.removeForwardHeader(ctx, f.id, f.text, text, html)
		if err != nil {
			return fixed, err
		}
		if done {
			fixed++
		}
	}
	return fixed, nil
}

func (s *Store) removeForwardHeader(ctx context.Context, id, was, text, html string) (bool, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()
	if text == "" {
		// The new file came without a caption, so the one from before still counts.
		if err = tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT text FROM message_edits
			WHERE message_id = ?1 AND substr(text, 1, length(?2)) <> ?2
			ORDER BY replaced_at DESC, rowid DESC LIMIT 1), '')`, id, forwardHeader).Scan(&text); err != nil {
			return false, err
		}
	}
	res, err := tx.ExecContext(ctx, `UPDATE messages SET text = ?1, html = ?2,
		extra = CASE WHEN extra = '' THEN '{"forwarded":{}}' WHEN json_extract(extra, '$.forwarded') IS NULL THEN json_patch(extra, '{"forwarded":{}}') ELSE extra END
		WHERE id = ?3 AND text = ?4 AND deleted = 0`, text, html, id, was)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, nil // changed in the meantime
	}
	// These were no edits by a person. What is left after this was one.
	if _, err = tx.ExecContext(ctx, `DELETE FROM message_edits WHERE message_id = ?1
		AND (text = ?2 OR substr(text, 1, length(?3)) = ?3)`, id, text, forwardHeader); err != nil {
		return false, err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE messages SET edited_at = 0 WHERE id = ?1
		AND NOT EXISTS (SELECT 1 FROM message_edits WHERE message_id = ?1)`, id); err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	m, err := s.emitMessage(ctx, id)
	if err == nil {
		_, _ = s.emitChat(ctx, m.ChatID) // the inbox shows the last text
	}
	return true, err
}
