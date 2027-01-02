package mail

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"
)

// Many mails at once go through the outbox, each one as a mail of its own, so that nobody has to wait
// for them and every one of them is sent at most once. What is here only remembers which mails belong
// together, to tell how far it is.

const (
	// MaxBatch is how many mails can go out with one call.
	MaxBatch = 100
	// OutLeft is for a mail that is not in the outbox any more without this computer knowing why, such
	// as one that the Cloud sent.
	OutLeft = "left"

	keepBatches = 30
	batchPrefix = "batch:"
)

// Batch is a number of mails that go out together.
type Batch struct {
	ID        string      `json:"id"`
	MailboxID string      `json:"mailbox_id"`
	CreatedAt int64       `json:"created_at"`
	Mails     []BatchMail `json:"mails"`
}

// BatchMail is one of them. The state is that of the outbox.
type BatchMail struct {
	ID      string   `json:"id,omitempty"` // in the outbox
	To      []string `json:"to"`
	Subject string   `json:"subject"`
	State   string   `json:"state"`
	SendAt  int64    `json:"send_at,omitempty"`
	Error   string   `json:"error,omitempty"`
}

// SendMany puts mails in the outbox that go out one after another, from a moment on. A time that passed
// is now, and with pause there is that much time between two of them. A mail that the outbox does not
// take has an error; the others go.
func (b *Both) SendMany(ctx context.Context, mails []Outgoing, at int64, pause time.Duration) (*Batch, error) {
	if len(mails) == 0 || len(mails) > MaxBatch {
		return nil, invalid("Send 1 to %d mails at once", MaxBatch)
	}
	waiting, err := b.Outbox(anywhere(ctx))
	if err != nil {
		return nil, err
	}
	if len(waiting)+len(mails) > maxOutbox {
		return nil, invalid("There are already %d mails waiting to be sent, and there is room for %d. Nothing was sent", len(waiting), maxOutbox)
	}
	now := time.Now()
	out := &Batch{ID: fmt.Sprintf("b%012x%s", now.UnixMilli(), newID("")), MailboxID: mails[0].MailboxID, CreatedAt: now.UnixMilli()}
	// The first one can be gone before the last one is in.
	b.batches.Lock()
	defer b.batches.Unlock()
	next := max(at, now.UnixMilli())
	for _, m := range mails {
		m.Bulk = true
		one := BatchMail{To: []string{}, Subject: m.Subject, State: OutWaiting}
		for _, a := range slices.Concat(m.To, m.Cc, m.Bcc) {
			one.To = append(one.To, a.Email)
		}
		next = max(next, time.Now().UnixMilli())
		p, err := b.Schedule(ctx, m, next)
		next += max(pause.Milliseconds(), 1) // so that they go in this order
		switch {
		case err == nil:
			one.ID, one.SendAt = p.ID, p.SendAt
		case MaybeSent(err):
			one.State, one.Error = OutUnsure, sentence(err)
		default:
			one.State, one.Error = OutFailed, sentence(err)
		}
		out.Mails = append(out.Mails, one)
	}
	return out, b.keepBatch(ctx, out)
}

// Batch tells how far mails are that went out together.
func (b *Both) Batch(ctx context.Context, id string) (*Batch, error) {
	out, err := b.batch(ctx, `key = ?`, batchPrefix+id)
	if err != nil {
		return nil, err
	}
	if !reaches(ctx, out.MailboxID) {
		return nil, ErrNotFound
	}
	waiting, err := b.Outbox(ctx)
	if err != nil {
		return nil, err
	}
	// One that went while the outbox was read is known by now.
	if out, err = b.batch(ctx, `key = ?`, batchPrefix+id); err != nil {
		return nil, err
	}
	for i := range out.Mails {
		m := &out.Mails[i]
		if m.ID == "" || m.State == OutSent || m.State == OutGone {
			continue
		}
		at := slices.IndexFunc(waiting, func(p Planned) bool { return p.ID == m.ID })
		if at < 0 {
			m.State, m.Error = OutLeft, ""
			continue
		}
		m.State, m.Error, m.SendAt = waiting[at].State, waiting[at].Error, waiting[at].SendAt
	}
	return out, nil
}

func (s *Service) batch(ctx context.Context, where string, arg string) (*Batch, error) {
	var raw string
	err := s.db.r.QueryRowContext(ctx, `SELECT value FROM settings WHERE `+where, arg).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var out Batch
	return &out, json.Unmarshal([]byte(raw), &out)
}

func (s *Service) keepBatch(ctx context.Context, b *Batch) error {
	return s.db.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, batchPrefix+b.ID, asJSON(b)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM settings WHERE key LIKE ?1 AND key NOT IN (SELECT key FROM settings WHERE key LIKE ?1 ORDER BY key DESC LIMIT ?2)`, batchPrefix+"%", keepBatches)
		return err
	})
}

// leftBatch writes down what became of a mail that left the outbox.
func (s *Service) leftBatch(p *Planned, state string) {
	if !p.Mail.Bulk {
		return
	}
	s.batches.Lock()
	defer s.batches.Unlock()
	ctx := context.Background() // also while the program stops
	b, err := s.batch(ctx, `key LIKE '`+batchPrefix+`%' AND instr(value, ?) > 0`, `"`+p.ID+`"`)
	if err != nil {
		return // too long ago
	}
	for i := range b.Mails {
		if b.Mails[i].ID == p.ID {
			b.Mails[i].State, b.Mails[i].Error = state, ""
		}
	}
	if err = s.keepBatch(ctx, b); err != nil {
		s.log.Warn().Err(err).Msg("What became of a planned mail was not kept")
	}
}
