package mail

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/IAMichan/atrium/core/internal/keychain"
)

// Mailboxes can also be on an always-on Atrium, such as the one in the cloud. Then rules, snoozed mail
// and planned mail work while all computers are off, and every device shows the same. A mailbox is in one
// place: two that work through the same rules and the same planned mail would do everything twice.
//
// So a move has two steps. First a computer gives the mailbox with everything that belongs to it, and the
// other side only keeps that, sealed and unused (HoldBoxes). Then the computer forgets the mailbox and
// writes down that it still has to say so (departed), and only after that the other side starts to use it
// (StartBoxes). When the power fails in between, the mailbox is either still here, or complete there and
// waiting for the last word, which is said again later. It never works in two places.

const movingSchema = `
CREATE TABLE IF NOT EXISTS arriving (id TEXT PRIMARY KEY, at INTEGER NOT NULL, bundle BLOB NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS departed (id TEXT PRIMARY KEY, host TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
`

// zone is where the person is, for a server that is somewhere else.
var zone atomic.Pointer[time.Location]

// here is the time zone that days are counted in.
func here() *time.Location {
	if z := zone.Load(); z != nil {
		return z
	}
	return time.Local
}

// SetZone says where the person is, on an always-on Atrium.
func (s *Service) SetZone(z *time.Location) {
	if s.server && z != nil {
		zone.Store(z)
	}
}

// ownTables are what a person made for a mailbox. The mail itself comes from its server again.
var ownTables = []string{"outbox", "outbox_files", "sent_copies", "snoozes", "followups", "rules", "rule_log", "rule_kept",
	"unsubscribed", "signatures", "signature_html", "signature_pictures", "invite_answers"}

// sharedTables are not of one mailbox. They are copied, and stay here too.
var sharedTables = []string{"rules", "templates"}

// row is a line of a table: text and numbers as they are, and bytes as {"b":"base64"}.
type row map[string]any

// Moved is a mailbox with everything that belongs to it.
type Moved struct {
	Box Mailbox `json:"box"`
	// Secret is the password, or the sign-in at Microsoft.
	Secret string           `json:"secret,omitempty"`
	Own    map[string][]row `json:"own"`
}

// Bundle is what moves together: one mailbox, or the one with a sign-in and those that use it.
type Bundle struct {
	Boxes []Moved `json:"boxes"`
	// Shared are the rules for all mailboxes and the templates.
	Shared map[string][]row `json:"shared"`
}

const (
	maxGroup   = 50
	maxBundle  = 180 << 20 // of files that wait to be sent
	heldFor    = 60 * 24 * time.Hour
	giveBoxFor = 5 * time.Minute
)

var (
	errMoving = &Invalid{"This mailbox is being moved right now. Try again in a moment"}
	mailboxID = regexp.MustCompile(`^m[0-9a-f]{16}$`)
	column    = regexp.MustCompile(`^[a-z_]+$`)
)

func (s *Service) isMoving(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.moving[id]
}

// --- giving -----------------------------------------------------------------------------------------

// Taker is the always-on Atrium that a mailbox moves to.
type Taker interface {
	// Host names it, so that the last word goes to the right one.
	Host() string
	Hold(ctx context.Context, id string, b Bundle) error
	Start(ctx context.Context, id string) error
}

// Group gives the mailboxes that can only move together with this one, itself included. The one with the
// sign-in comes first.
func Group(list []Mailbox, id string) []Mailbox {
	i := slices.IndexFunc(list, func(m Mailbox) bool { return m.ID == id })
	if i < 0 {
		return nil
	}
	owner := cmp.Or(list[i].SessionOf, id)
	var out []Mailbox
	for _, m := range list {
		if m.ID == owner {
			out = slices.Insert(out, 0, m)
		} else if m.SessionOf == owner {
			out = append(out, m)
		}
	}
	return out
}

// CanMove says why a mailbox has to stay on the computer, or nothing.
func CanMove(m Mailbox) error {
	if m.Kind == KindWeb {
		return invalid("This mailbox runs in its own web page, which needs the app on your computer")
	}
	if m.Place().OnThisComputer() || !m.IMAP.outside() || !m.SMTP.outside() {
		return errInside
	}
	return nil
}

// Release moves a mailbox, and those that share its sign-in, to an always-on Atrium. When that does not
// work they stay here.
func (s *Service) Release(ctx context.Context, id string, to Taker) error {
	if s.demo || s.server {
		return invalid("These mailboxes cannot be moved")
	}
	list, err := s.db.mailboxes(ctx)
	if err != nil {
		return err
	}
	group := Group(list, id)
	if len(group) == 0 {
		return ErrNotFound
	}
	for _, m := range group {
		if err = CanMove(m); err != nil {
			return err
		}
	}
	return s.releaseGroup(ctx, group, to)
}

func (s *Service) releaseGroup(ctx context.Context, group []Mailbox, to Taker) error {
	s.mu.Lock()
	for _, m := range group {
		if s.moving[m.ID] {
			s.mu.Unlock()
			return errMoving
		}
	}
	for _, m := range group {
		s.moving[m.ID] = true
	}
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		for _, m := range group {
			delete(s.moving, m.ID)
		}
		s.mu.Unlock()
		s.nudge()
	}()
	if group[0].Kind == KindWeb && s.jobs.writingMail(group) {
		return invalid("Wait for Outlook to finish sending mail or saving drafts before moving these mailboxes")
	}
	for _, m := range group {
		s.stopWorker(m.ID)
	}
	if err := s.release(ctx, group, to); err != nil {
		for _, m := range group {
			if m.Kind != KindWeb {
				s.startWorker(m)
			}
			s.publishMailbox(m.ID)
		}
		return err
	}
	// Whatever happens to this answer, it is said again later (FinishMoves).
	_ = s.startThere(context.WithoutCancel(ctx), group[0].ID, to)
	return nil
}

func (s *Service) release(ctx context.Context, group []Mailbox, to Taker) error {
	// No sign-in is renewed while it is on its way.
	defer s.tokens.lock(group[0].ID)()
	b := Bundle{Shared: map[string][]row{}}
	err := s.db.tx(ctx, func(tx *sql.Tx) (err error) {
		size := 0
		for _, m := range group {
			var n int
			if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM outbox WHERE mailbox_id = ? AND state = ?`, m.ID, OutSending).Scan(&n); err != nil {
				return err
			}
			if n > 0 {
				return errBusy
			}
			if err = tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT SUM(f.size) FROM outbox_files f JOIN outbox o ON o.id = f.outbox_id WHERE o.mailbox_id = ?1), 0)
				+ COALESCE((SELECT SUM(length(raw)) FROM sent_copies WHERE mailbox_id = ?1), 0)`, m.ID).Scan(&n); err != nil {
				return err
			}
			if size += n; size > maxBundle*3/4 {
				return invalid("There is too much planned mail with files in this mailbox. Send or cancel some of it first")
			}
			one := Moved{Box: m, Own: map[string][]row{}}
			for _, table := range ownTables {
				query := `SELECT * FROM ` + table + ` WHERE mailbox_id = ?`
				if table == "outbox_files" {
					query = `SELECT f.* FROM outbox_files f JOIN outbox o ON o.id = f.outbox_id WHERE o.mailbox_id = ?`
				}
				if one.Own[table], err = readRows(ctx, tx, query, m.ID); err != nil {
					return err
				}
			}
			b.Boxes = append(b.Boxes, one)
		}
		if b.Shared["rules"], err = readRows(ctx, tx, `SELECT * FROM rules WHERE mailbox_id IS NULL`); err != nil {
			return err
		}
		b.Shared["templates"], err = readRows(ctx, tx, `SELECT * FROM templates`)
		return err
	})
	if err != nil {
		return err
	}
	for i, m := range group {
		// The place of the secret can have changed since the list was read.
		now, err := s.db.mailbox(ctx, m.ID)
		if err != nil {
			return err
		}
		if m.SessionOf != "" || m.Kind == KindWeb {
			continue
		}
		if b.Boxes[i].Secret, err = s.secrets.Get(m.ID, now.SecretIn); isMissingSecret(err) {
			return invalid("%s has no password here. Fill that in first", m.Name)
		} else if err != nil {
			return errors.New("the password could not be read from the keychain")
		}
	}
	give, cancel := context.WithTimeout(ctx, giveBoxFor)
	defer cancel()
	if err = to.Hold(give, group[0].ID, b); err != nil {
		return err
	}
	// It is there now, so this goes on when the app no longer waits.
	ctx = context.WithoutCancel(ctx)
	if err = s.db.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO departed (id, host, at) VALUES (?, ?, ?)`, group[0].ID, to.Host(), time.Now().UnixMilli()); err != nil {
			return err
		}
		if group[0].Kind == KindWeb {
			if err := checkOutlookSource(ctx, tx, group); err != nil {
				return err
			}
		}
		for _, m := range group {
			if _, err := tx.ExecContext(ctx, `DELETE FROM mailboxes WHERE id = ?`, m.ID); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	for _, m := range group {
		s.stopWorker(m.ID) // somebody may have asked to connect it again in the meantime
		if err = s.secrets.Remove(m.ID, m.SecretIn); err != nil {
			s.log.Warn().Msg("The password of a mailbox that moved could not be removed here")
		}
		if err = s.forgotten(ctx, m.ID); err != nil {
			s.log.Warn().Msg("Something of a mailbox that moved stayed here")
		}
	}
	return nil
}

// startThere says the last word about a mailbox that left.
func (s *Service) startThere(ctx context.Context, id string, to Taker) error {
	err := to.Start(ctx, id)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return err
	}
	_, dbErr := s.db.w.ExecContext(ctx, `DELETE FROM departed WHERE id = ? AND host = ?`, id, to.Host())
	return errors.Join(err, dbErr)
}

// FinishMoves repeats the last step and returns the groups that no longer need a retry.
func (s *Service) FinishMoves(ctx context.Context, to Taker) ([]string, error) {
	ids, err := s.waiting(ctx, `SELECT id FROM departed WHERE host = ?`, to.Host())
	var done []string
	for _, id := range ids {
		if e := s.startThere(ctx, id, to); e != nil {
			err = errors.Join(err, e)
		} else {
			done = append(done, id)
		}
	}
	return done, err
}

func (s *Service) waiting(ctx context.Context, query string, args ...any) ([]string, error) {
	rows, err := s.db.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func readRows(ctx context.Context, tx *sql.Tx, query string, args ...any) ([]row, error) {
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	names, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []row{}
	for rows.Next() {
		values, into := make([]any, len(names)), make([]any, len(names))
		for i := range values {
			into[i] = &values[i]
		}
		if err = rows.Scan(into...); err != nil {
			return nil, err
		}
		r := row{}
		for i, name := range names {
			if raw, ok := values[i].([]byte); ok {
				r[name] = map[string]string{"b": base64.StdEncoding.EncodeToString(raw)}
			} else {
				r[name] = values[i]
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// --- taking -----------------------------------------------------------------------------------------

// boxOf is the mailbox as this Atrium would have made it itself. What another computer says goes through
// the same checks as what a person types.
func boxOf(m Mailbox) (Mailbox, error) {
	logo := Logo{Light: m.Logo, Dark: m.LogoDark}
	n := Synced{Key: m.Key(), Email: m.Email, Name: m.Name, Sender: m.Sender, Color: m.Color, Logo: &logo, Notify: m.Notify, Group: m.Group, Place: m.Place(), SessionOf: m.SessionOf}
	out, err := n.box()
	out.ID, out.Position = m.ID, m.Position
	return out, err
}

func (b *Bundle) check(id string) error {
	wrong := invalid("This mailbox from another computer does not look right")
	if len(b.Boxes) == 0 || len(b.Boxes) > maxGroup || b.Boxes[0].Box.ID != id || b.Boxes[0].Box.SessionOf != "" {
		return wrong
	}
	seen := map[string]bool{}
	for i := range b.Boxes {
		m := &b.Boxes[i]
		if !mailboxID.MatchString(m.Box.ID) || seen[m.Box.ID] || i > 0 && (m.Box.SessionOf != id || m.Box.Provider != ProviderMicrosoft) {
			return wrong
		}
		seen[m.Box.ID] = true
		box, err := boxOf(m.Box)
		if err != nil {
			return err
		}
		if err = CanMove(box); err != nil {
			return err
		}
		m.Box = box
	}
	return nil
}

// HoldBoxes keeps what a computer gives until StartBoxes. Asking twice, after an answer that got lost, is
// harmless.
func (s *Service) HoldBoxes(ctx context.Context, id string, b Bundle) error {
	if !s.server || s.demo {
		return invalid("This Atrium does not take mailboxes of others")
	}
	if err := b.check(id); err != nil {
		return err
	}
	s.adding.Lock()
	defer s.adding.Unlock()
	if here, err := s.arrived(ctx, id); here || err != nil {
		return cmp.Or(err, ErrDuplicate)
	}
	list, err := s.db.mailboxes(ctx)
	if err != nil {
		return err
	}
	if len(list)+len(b.Boxes) > maxMailboxes {
		return invalid("Atrium holds at most %d mailboxes", maxMailboxes)
	}
	for _, m := range b.Boxes {
		if slices.ContainsFunc(list, func(o Mailbox) bool { return o.Key() == m.Box.Key() }) {
			return ErrDuplicate
		}
	}
	first := &b.Boxes[0]
	if first.Box.Provider == ProviderMicrosoft {
		var g grant
		if json.Unmarshal([]byte(first.Secret), &g) != nil || g.Client == "" || g.Refresh == "" {
			return ErrPassword
		}
		// Trying it would renew it, and then the computer could not keep the one it has.
	} else if password, err := cleanPassword(first.Box.Provider, first.Secret); err != nil || password != first.Secret {
		return ErrPassword
	} else if err = checkMoved(ctx, &first.Box, password); err != nil {
		return err
	}
	raw, err := json.Marshal(b)
	if err != nil {
		return err
	}
	// Whether everything fits shows now, while the computer still has it.
	tx, err := s.db.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	err = unpack(ctx, tx, &b, keychain.InFile)
	_ = tx.Rollback()
	if err != nil {
		return fmt.Errorf("the mailbox does not fit: %w", err)
	}
	now := time.Now()
	return s.db.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM arriving WHERE at < ?`, now.Add(-heldFor).UnixMilli()); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO arriving (id, at, bundle) VALUES (?, ?, ?)`, id, now.UnixMilli(), raw)
		return err
	})
}

// checkMoved signs in from here. A server of mail can refuse who comes from another place, and that has to
// show before the computer forgets the mailbox. It is replaced in tests.
var checkMoved = check

func (s *Service) arrived(ctx context.Context, id string) (bool, error) {
	var n int
	err := s.db.r.QueryRowContext(ctx, `SELECT COUNT(*) FROM mailboxes WHERE id = ?`, id).Scan(&n)
	return n > 0, err
}

// StartBoxes puts what HoldBoxes kept to work. The computer has forgotten it by now.
func (s *Service) StartBoxes(ctx context.Context, id string) error {
	if !s.server {
		return ErrNotFound
	}
	s.adding.Lock()
	defer s.adding.Unlock()
	if here, err := s.arrived(ctx, id); here || err != nil {
		return err // said before, and the answer got lost
	}
	var raw []byte
	if err := s.db.r.QueryRowContext(ctx, `SELECT bundle FROM arriving WHERE id = ?`, id).Scan(&raw); err != nil {
		return missing(err)
	}
	var b Bundle
	if err := json.Unmarshal(raw, &b); err != nil {
		return err
	}
	ctx = context.WithoutCancel(ctx)
	in, err := s.secrets.Set(id, b.Boxes[0].Secret)
	if err != nil {
		return err
	}
	if err = s.db.tx(ctx, func(tx *sql.Tx) error {
		if err := unpack(ctx, tx, &b, in); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM arriving WHERE id = ?`, id)
		return err
	}); err != nil {
		return err
	}
	for _, m := range b.Boxes {
		if box, err := s.db.mailbox(ctx, m.Box.ID); err == nil {
			s.startWorker(box)
		}
		s.publishMailbox(m.Box.ID)
	}
	s.publishRules()
	s.nudge()
	return nil
}

func unpack(ctx context.Context, tx *sql.Tx, b *Bundle, secretIn string) error {
	var before int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM mailboxes`).Scan(&before); err != nil {
		return err
	}
	for i := range b.Boxes {
		m := &b.Boxes[i].Box
		in := secretIn
		if m.SessionOf != "" {
			in = ""
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO mailboxes (id, kind, provider, name, sender, email, color, logo, logo_dark, position, in_group, username, imap, smtp, url, session_of, notify, secret_in)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			m.ID, m.Kind, m.Provider, m.Name, m.Sender, m.Email, m.Color, m.Logo, m.LogoDark, m.Position, m.Group, m.Username, serverJSON(m.IMAP), serverJSON(m.SMTP), m.URL, m.SessionOf, m.Notify, in); err != nil {
			return err
		}
		planned := map[string]bool{}
		for _, r := range b.Boxes[i].Own["outbox"] {
			if id, ok := r["id"].(string); ok {
				planned[id] = true
			}
		}
		for _, table := range ownTables {
			for _, r := range b.Boxes[i].Own[table] {
				if table == "outbox_files" {
					if id, _ := r["outbox_id"].(string); !planned[id] {
						return invalid("A file is of no mail")
					}
				} else {
					r["mailbox_id"] = m.ID
				}
				if table == "rule_log" {
					delete(r, "n") // counted again here
				}
				if err := writeRow(ctx, tx, "INSERT", table, r); err != nil {
					return err
				}
			}
		}
	}
	// The first computer that moves decides about what is for all mailboxes. Later ones only add.
	if before == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM rules WHERE mailbox_id IS NULL`); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM templates`); err != nil {
			return err
		}
	}
	for _, table := range sharedTables {
		for _, r := range b.Shared[table] {
			if table == "rules" {
				r["mailbox_id"] = nil
			}
			if err := writeRow(ctx, tx, "INSERT OR IGNORE", table, r); err != nil {
				return err
			}
		}
	}
	return nil
}

// writeRow puts a line in a table. Columns that this version does not know are left out: they are of a
// newer Atrium.
func writeRow(ctx context.Context, tx *sql.Tx, how, table string, r row) error {
	rows, err := tx.QueryContext(ctx, `SELECT name FROM pragma_table_info(?)`, table)
	if err != nil {
		return err
	}
	known := map[string]bool{}
	for rows.Next() {
		var name string
		if err = rows.Scan(&name); err != nil {
			break
		}
		known[name] = true
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return err
	}
	var names []string
	var values []any
	for _, name := range slices.Sorted(maps.Keys(r)) {
		if !known[name] || !column.MatchString(name) {
			continue
		}
		v := r[name]
		switch x := v.(type) {
		case map[string]any:
			text, _ := x["b"].(string)
			raw, err := base64.StdEncoding.DecodeString(text)
			if err != nil {
				return err
			}
			v = raw
		case json.Number:
			n, err := x.Int64()
			if err != nil {
				return err
			}
			v = n
		}
		names, values = append(names, name), append(values, v)
	}
	_, err = tx.ExecContext(ctx, how+` INTO `+table+` (`+strings.Join(names, ", ")+`) VALUES (?`+strings.Repeat(", ?", len(names)-1)+`)`, values...)
	return err
}

// UnmarshalJSON keeps numbers whole: a moment in milliseconds does not always survive as a float64.
func (r *row) UnmarshalJSON(raw []byte) error {
	d := json.NewDecoder(strings.NewReader(string(raw)))
	d.UseNumber()
	m := map[string]any{}
	if err := d.Decode(&m); err != nil {
		return err
	}
	*r = m
	return nil
}

// RenewSignIn takes a new sign-in at Microsoft for a mailbox that is here. The browser can only bring it
// back to the computer of the person.
func (s *Service) RenewSignIn(ctx context.Context, id, who string, g grant, access string, expires int) (*Mailbox, error) {
	if !s.server || g.Client == "" || g.Refresh == "" {
		return nil, ErrNotFound
	}
	return s.signedInAgain(ctx, id, who, g, accessToken{access, time.Now().Add(time.Duration(expires) * time.Second)})
}
