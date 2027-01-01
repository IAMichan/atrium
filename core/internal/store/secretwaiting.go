package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
)

// WaitingSecret is a secret for somebody whose key is not here yet. It belongs to the message that
// asked them for it: when that is deleted, the secret is gone too.
type WaitingSecret struct {
	ID        string
	MessageID string
	ChatID    string
	Sealed    []byte // the store cannot open it
	Problem   string // why it could not go; then it waits for the person
}

// bringsKey says that a message has the key of somebody else.
func (n *NewMessage) bringsKey() bool {
	return n.Secret != nil && !n.IsMe && n.Secret.Kind != secret.KindSecret
}

func (s *Store) tellSecretNews() {
	select {
	case s.secretNews <- struct{}{}:
	default:
	}
}

// SecretNews has something after a key came, was agreed to, or a secret began to wait.
func (s *Store) SecretNews() <-chan struct{} { return s.secretNews }

// LastSecretAsk gives the newest message of the user that asks for a key in a chat, "" for none.
func (s *Store) LastSecretAsk(ctx context.Context, chatID string) (id string, err error) {
	err = s.r.QueryRowContext(ctx, `SELECT id FROM messages WHERE chat_id = ? AND `+isSecret+` AND is_me = 1 AND status <> 'failed'
		AND json_extract(extra, '$.secret.kind') = ? ORDER BY ts DESC, rowid DESC LIMIT 1`, chatID, secret.KindAsk).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// AddWaitingSecret keeps a secret until the question for the key is answered.
func (s *Store) AddWaitingSecret(ctx context.Context, w WaitingSecret) (*model.Message, error) {
	res, err := s.w.ExecContext(ctx, `INSERT INTO secret_waiting (id, message_id, sealed) SELECT ?, id, ? FROM messages WHERE id = ? AND deleted = 0`,
		w.ID, w.Sealed, w.MessageID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrNotFound // the question was taken back meanwhile
	}
	s.tellSecretNews()
	return s.emitMessage(ctx, w.MessageID)
}

// WaitingSecrets gives those that did not run into a problem, in the order they were written.
func (s *Store) WaitingSecrets(ctx context.Context) ([]WaitingSecret, error) {
	rows, err := s.w.QueryContext(ctx, `SELECT w.id, w.message_id, m.chat_id, w.sealed FROM secret_waiting w JOIN messages m ON m.id = w.message_id
		WHERE w.problem = '' ORDER BY w.n`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []WaitingSecret
	for rows.Next() {
		var w WaitingSecret
		if err = rows.Scan(&w.ID, &w.MessageID, &w.ChatID, &w.Sealed); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// IsSecretWaiting says whether a secret still waits: the question for it can be deleted at any time.
func (s *Store) IsSecretWaiting(ctx context.Context, id string) (waits bool, err error) {
	err = s.w.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM secret_waiting WHERE id = ?)`, id).Scan(&waits)
	return waits, err
}

// FailWaitingSecret keeps a secret that could not go, with the reason.
func (s *Store) FailWaitingSecret(ctx context.Context, w WaitingSecret, problem string) error {
	return s.changeWaiting(ctx, w.MessageID, `UPDATE secret_waiting SET problem = ? WHERE id = ?`, problem, w.ID)
}

// RemoveWaitingSecret forgets a secret that went.
func (s *Store) RemoveWaitingSecret(ctx context.Context, w WaitingSecret) error {
	return s.changeWaiting(ctx, w.MessageID, `DELETE FROM secret_waiting WHERE id = ?`, w.ID)
}

// RetryWaitingSecrets lets those of a question that had a problem go again.
func (s *Store) RetryWaitingSecrets(ctx context.Context, messageID string) error {
	defer s.tellSecretNews()
	return s.changeWaiting(ctx, messageID, `UPDATE secret_waiting SET problem = '' WHERE message_id = ?`, messageID)
}

// CancelWaitingSecrets forgets those of a question.
func (s *Store) CancelWaitingSecrets(ctx context.Context, messageID string) error {
	return s.changeWaiting(ctx, messageID, `DELETE FROM secret_waiting WHERE message_id = ?`, messageID)
}

// changeWaiting changes something about what waits for a question, and tells the app.
func (s *Store) changeWaiting(ctx context.Context, messageID, q string, args ...any) error {
	if _, err := s.w.ExecContext(ctx, q, args...); err != nil {
		return err
	}
	_, err := s.emitMessage(ctx, messageID)
	return err
}

// dropWaitingSecrets forgets those of an account.
func (s *Store) dropWaitingSecrets(ctx context.Context, accountID string) error {
	_, err := s.w.ExecContext(ctx, `DELETE FROM secret_waiting WHERE message_id IN
		(SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id IN (SELECT message_id FROM secret_waiting) AND c.account_id = ?)`, accountID)
	return err
}

func (s *Store) loadWaitingSecrets(ctx context.Context, db *sql.DB, msgs []*model.Message) error {
	var ids []string
	var byID map[string]*model.Message
	for _, m := range msgs {
		if m.Secret == nil || !m.Sender.IsMe || m.Secret.Kind != secret.KindAsk {
			continue
		}
		if byID == nil {
			byID = map[string]*model.Message{}
		}
		ids = append(ids, m.ID)
		byID[m.ID] = m
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := db.QueryContext(ctx, `SELECT message_id, count(*), COALESCE(MAX(problem), '') FROM secret_waiting
		WHERE message_id IN (`+placeholders(len(ids))+`) GROUP BY message_id`, anySlice(ids)...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, problem string
		var waiting int
		if err = rows.Scan(&id, &waiting, &problem); err != nil {
			return err
		}
		if m := byID[id]; m != nil {
			m.Secret.Waiting, m.Secret.Problem = waiting, problem
		}
	}
	return rows.Err()
}
