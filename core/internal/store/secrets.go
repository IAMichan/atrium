package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
)

// takeSecret turns a text that only Atrium can read into the kind it has here. From then on every
// list, notification, search, export and AI agent gets the line that says what it is. What the network
// has goes to the extra column, sealed as it came.
func (n *NewMessage) takeSecret() {
	if (n.Kind != "" && n.Kind != "text") || len(n.Attachments) > 0 {
		return
	}
	w, ok := secret.Read(n.Text)
	if !ok {
		return
	}
	n.Secret = &storedSecret{w.Kind, n.Text}
	n.Kind, n.Text, n.HTML, n.Previews = model.KindSecret, model.SecretText(w.Kind), "", nil
}

type storedSecret struct {
	Kind string `json:"kind"`
	Raw  string `json:"raw"`
}

const isSecret = `kind = 'secret' AND deleted = 0`

// findSecrets does the same for what an Atrium from before this stored as a text: somebody who gets a
// secret often updates because of it. The search index finds them, and there are none the second time.
func (s *Store) findSecrets(ctx context.Context) error {
	rows, err := s.w.QueryContext(ctx, `SELECT id, text, extra FROM messages WHERE rowid IN (
		SELECT rowid FROM messages_fts WHERE messages_fts MATCH '"atrium secret 1" OR "atrium key 1" OR "atrium ask 1"')
		AND kind = 'text' AND deleted = 0 AND attachments IN ('', '[]')`)
	if err != nil {
		return err
	}
	type found struct{ id, text, extra string }
	var all []found
	for rows.Next() {
		var f found
		if err = rows.Scan(&f.id, &f.text, &f.extra); err != nil {
			_ = rows.Close()
			return err
		}
		all = append(all, f)
	}
	if err = errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, f := range all {
		n := NewMessage{Text: f.text}
		if n.takeSecret(); n.Secret == nil {
			continue
		}
		var x messageExtra
		if f.extra != "" {
			if err = json.Unmarshal([]byte(f.extra), &x); err != nil {
				continue
			}
		}
		x.Secret, x.Previews = n.Secret, nil
		raw, err := json.Marshal(x)
		if err != nil {
			return err
		}
		if _, err = s.w.ExecContext(ctx, `UPDATE messages SET kind = ?, text = ?, html = '', extra = ? WHERE id = ? AND text = ?`,
			n.Kind, n.Text, string(raw), f.id, f.text); err != nil {
			return err
		}
	}
	return nil
}

// SecretKey is a public key of somebody: one that the user has for them, or one on a card they sent.
type SecretKey struct {
	Person   string
	Key      string
	At       int64
	Verified bool
}

// SecretKeys gives the keys that the user has for people of a network.
func (s *Store) SecretKeys(ctx context.Context, network string) ([]SecretKey, error) {
	return s.secretKeys(ctx, `SELECT person_id, key, at, verified FROM secret_people WHERE network = ? ORDER BY at DESC`, network)
}

func (s *Store) secretKeys(ctx context.Context, q string, args ...any) ([]SecretKey, error) {
	rows, err := s.r.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SecretKey
	for rows.Next() {
		var k SecretKey
		if err = rows.Scan(&k.Person, &k.Key, &k.At, &k.Verified); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// SetSecretKey remembers the key of a person.
func (s *Store) SetSecretKey(ctx context.Context, network string, k SecretKey) error {
	_, err := s.w.ExecContext(ctx, `INSERT INTO secret_people (network, person_id, key, at, verified) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (network, person_id) DO UPDATE SET key = excluded.key, at = excluded.at, verified = excluded.verified`,
		network, k.Person, k.Key, k.At, b2i(k.Verified))
	if err == nil {
		s.tellSecretNews()
	}
	return err
}

// SecretCards gives the newest card of everybody on a network who sent one. A forwarded card is of
// somebody else than who sent it.
func (s *Store) SecretCards(ctx context.Context, network string) ([]SecretKey, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT m.sender_id, m.extra, m.ts FROM messages m JOIN chats c ON c.id = m.chat_id
		WHERE m.`+isSecret+` AND m.is_me = 0 AND m.sender_id <> '' AND c.network = ? ORDER BY m.ts DESC, m.rowid DESC`, network)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SecretKey
	for rows.Next() {
		var person, extra string
		var at int64
		if err = rows.Scan(&person, &extra, &at); err != nil {
			return nil, err
		}
		w, ok := wireOf(extra)
		if key, is := w.Key(); ok && is && !slices.ContainsFunc(out, func(k SecretKey) bool { return k.Person == person }) {
			out = append(out, SecretKey{Person: person, Key: key.String(), At: at})
		}
	}
	return out, rows.Err()
}

func wireOf(extra string) (w secret.Wire, ok bool) {
	var x messageExtra
	if json.Unmarshal([]byte(extra), &x) != nil || x.Secret == nil || x.Forwarded != nil {
		return w, false
	}
	return secret.Read(x.Secret.Raw)
}

// OwnSecretKeys gives the public keys that the user used in a chat, the last one first, and whether
// the others got one on a card.
func (s *Store) OwnSecretKeys(ctx context.Context, chatID string) (keys []secret.Public, card bool, err error) {
	rows, err := s.r.QueryContext(ctx, `SELECT extra FROM messages WHERE chat_id = ? AND `+isSecret+` AND is_me = 1 AND status <> 'failed'
		ORDER BY ts DESC, rowid DESC LIMIT 200`, chatID)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var extra string
		if err = rows.Scan(&extra); err != nil {
			return nil, false, err
		}
		w, _ := wireOf(extra)
		key, ok := w.Key()
		card = card || ok
		if !ok {
			key, ok = w.From()
		}
		if ok && !slices.Contains(keys, key) {
			keys = append(keys, key)
		}
	}
	return keys, card, rows.Err()
}

// SamePerson gives the other ids on a network of the contact behind one: WhatsApp has two for most.
func (s *Store) SamePerson(ctx context.Context, network, id string) ([]string, error) {
	ids, err := idsOf(s.r.QueryContext(ctx, `SELECT o.remote_id FROM identities i JOIN identities o ON o.contact_id = i.contact_id AND o.network = i.network
		WHERE i.network = ? AND i.remote_id = ? AND o.remote_id <> i.remote_id AND o.is_self = 0`, network, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return ids, err
}
