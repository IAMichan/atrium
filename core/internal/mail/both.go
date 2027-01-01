package mail

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
)

// Both is all mail that the app shows: that of this computer, and that of the always-on Atrium it
// follows. An id says where something is: what this computer does not know is there. What Both does not
// change, such as everything about web mailboxes, is only about this computer.
type Both struct {
	*Service
	line Line

	mu     sync.Mutex
	asking sync.Mutex
	known  known
	places map[string]int64 // of messages there that are not in the list at their own date
}

// Line reaches the always-on Atrium that the app follows.
type Line interface {
	// Host names it; empty when there is none.
	Host() string
	// Ask gives ErrUnreached when it cannot be reached, and ErrNoMail when it cannot have mailboxes.
	Ask(ctx context.Context, a Ask) (*Reply, error)
}

// ErrUnreached is for an always-on Atrium that does not answer.
var ErrUnreached = &errThere{"The Cloud cannot be reached right now. Try again in a moment", ErrOffline}

// ErrNoMail is for a computer, which keeps its mailboxes to itself, and for an older version.
var ErrNoMail error = &Invalid{"That Atrium cannot have mailboxes. It may need an update first"}

// known is what the other side said last.
type known struct {
	Host  string    `json:"host"`
	Boxes []Mailbox `json:"boxes"`

	can   bool      // it can have mailboxes
	at    time.Time // when that was asked
	quiet time.Time // until then it is not asked, because it did not answer
	down  bool
}

const (
	thereSetting = "there"
	boxesFresh   = time.Minute
	quietFor     = 15 * time.Second
	listWait     = 8 * time.Second
	askWait      = 3 * time.Minute
	thereLog     = int64(1) << 40 // on the numbers of the log there, so that they are not those of here
	maxPlaces    = 2000
)

// NewBoth puts the two together.
func NewBoth(s *Service, line Line) *Both {
	b := &Both{Service: s, line: line, places: map[string]int64{}}
	var raw string
	if s.db.r.QueryRowContext(context.Background(), `SELECT value FROM settings WHERE key = ?`, thereSetting).Scan(&raw) == nil {
		_ = json.Unmarshal([]byte(raw), &b.known)
	}
	b.known.can = len(b.known.Boxes) > 0
	return b
}

// --- asking ------------------------------------------------------------------------------------------

func (b *Both) host() string {
	if b.line == nil || b.server {
		return ""
	}
	return b.line.Host()
}

func (b *Both) ask(ctx context.Context, method string, args ...any) (*Reply, error) {
	host := b.host()
	if host == "" {
		return nil, ErrNotFound
	}
	b.mu.Lock()
	quiet := b.known.Host == host && time.Now().Before(b.known.quiet)
	b.mu.Unlock()
	if quiet {
		return nil, ErrUnreached
	}
	a := Ask{Method: method, Args: []json.RawMessage{}}
	if list, limited := ctx.Value(withinKey{}).([]string); limited {
		a.Within = &list
	}
	_, a.Offset = time.Now().Zone()
	for _, arg := range args {
		raw, err := json.Marshal(toWire(arg))
		if err != nil {
			return nil, err
		}
		a.Args = append(a.Args, raw)
	}
	ctx, cancel := context.WithTimeout(ctx, askWait)
	defer cancel()
	r, err := b.line.Ask(ctx, a)
	if errors.Is(err, ErrUnreached) {
		b.reached(host, false)
	} else if err == nil {
		b.reached(host, true)
	}
	return r, err
}

// reached remembers whether the other side answered, and tells the app when that changed.
func (b *Both) reached(host string, yes bool) {
	b.mu.Lock()
	k := &b.known
	if k.Host != host {
		b.mu.Unlock()
		return
	}
	was := k.down
	if k.down = !yes; yes {
		k.quiet = time.Time{}
	} else {
		k.quiet = time.Now().Add(quietFor)
	}
	if was && yes {
		k.at = time.Time{}
	}
	boxes := b.boxesNow()
	b.mu.Unlock()
	if was == !yes {
		return
	}
	for _, m := range boxes {
		b.hub.PublishLatest("mail.mailbox", m.ID, m)
		if yes {
			b.hub.PublishLatest("mail.changed", m.ID, map[string]string{"mailbox_id": m.ID, "folder_id": ""})
		}
	}
}

// boxesNow are the mailboxes as they were told, or as offline. The caller holds mu.
func (b *Both) boxesNow() []Mailbox {
	out := slices.Clone(b.known.Boxes)
	for i := range out {
		out[i].InCloud = true
		if b.known.down && out[i].State != StateNeedsPassword {
			out[i].State, out[i].Error = StateOffline, ErrUnreached.Error()
		}
	}
	return out
}

func one[T any](ctx context.Context, b *Both, method string, args ...any) (out T, err error) {
	r, err := b.ask(ctx, method, args...)
	if err != nil {
		return out, err
	}
	if len(r.Results) > 0 {
		if err = fromWire(r.Results[0], &out); err != nil {
			return out, err
		}
	}
	return out, errorOf(r.Code, r.Message)
}

func none(ctx context.Context, b *Both, method string, args ...any) error {
	r, err := b.ask(ctx, method, args...)
	if err != nil {
		return err
	}
	return errorOf(r.Code, r.Message)
}

// boxesThere are the mailboxes of the other side, without waiting long for it.
func (b *Both) boxesThere(ctx context.Context) []Mailbox {
	host := b.host()
	if host == "" {
		return nil
	}
	b.mu.Lock()
	same := b.known.Host == host
	fresh := same && (time.Since(b.known.at) < boxesFresh || time.Now().Before(b.known.quiet))
	// What is known is good enough to go on with, unless there was news.
	enough := same && len(b.known.Boxes) > 0 && (b.known.down || !b.known.at.IsZero())
	list := b.boxesNow()
	b.mu.Unlock()
	switch {
	case fresh:
	case enough:
		go b.look(context.WithoutCancel(ctx), host)
	default:
		list = b.look(ctx, host)
	}
	return only(ctx, list, func(m *Mailbox) string { return m.ID })
}

// look asks which mailboxes are there.
func (b *Both) look(ctx context.Context, host string) []Mailbox {
	b.asking.Lock()
	defer b.asking.Unlock()
	b.mu.Lock()
	if b.known.Host != host {
		b.known, b.places = known{Host: host}, map[string]int64{}
	} else if time.Since(b.known.at) < boxesFresh || time.Now().Before(b.known.quiet) { // somebody else just did
		defer b.mu.Unlock()
		return b.boxesNow()
	}
	b.mu.Unlock()
	asked := time.Now()
	wait, cancel := context.WithTimeout(anywhere(context.WithoutCancel(ctx)), listWait)
	defer cancel()
	list, err := one[[]Mailbox](wait, b, "Mailboxes")
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.known.Host != host {
		return nil
	}
	switch {
	case err == nil:
		b.known.can, b.known.at = true, asked
		if !slices.EqualFunc(list, b.known.Boxes, func(x, y Mailbox) bool { return x.ID == y.ID && x.Name == y.Name && x.Position == y.Position }) {
			b.known.Boxes = list
			_, err = b.db.w.ExecContext(wait, `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, thereSetting, asJSON(b.known))
			if err != nil {
				b.log.Warn().Err(err).Msg("Which mailboxes are in the cloud could not be stored")
			}
		}
		b.known.Boxes = list
	case errors.Is(err, ErrNoMail):
		b.known.can, b.known.Boxes, b.known.at = false, nil, asked
	}
	return b.boxesNow()
}

// Heard is for news of the other side about its mail. It says whether that is about mailboxes the app
// shows: a computer that is followed has news about its own.
func (b *Both) Heard(typ string) bool {
	host := b.host()
	b.mu.Lock()
	defer b.mu.Unlock()
	if typ == "mail.mailbox" || typ == "mail.removed" || typ == "mail.changed" {
		b.known.at = time.Time{}
	}
	return host != "" && b.known.Host == host && b.known.can
}

// CanMoveThere says whether the followed Atrium can have mailboxes. It asks when that is not known yet.
func (b *Both) CanMoveThere(ctx context.Context) bool {
	b.boxesThere(ctx)
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.known.Host != "" && b.known.Host == b.host() && b.known.can
}

// MoveThere gives a mailbox of this computer to the Atrium that is followed now.
func (b *Both) MoveThere(ctx context.Context, id string) error {
	err := b.Release(ctx, id, &taker{b, b.host()})
	if errors.Is(err, ErrDuplicate) {
		return invalid("This mailbox is in the Cloud already. Remove it from this computer")
	}
	return err
}

// Follow up what is left of moves, such as after the connection was lost.
func (b *Both) finishMoves(ctx context.Context) {
	if host := b.host(); host != "" {
		done, err := b.FinishMoves(ctx, &taker{b, host})
		if err != nil {
			b.log.Warn().Msg("A mailbox that moved could not be started in the cloud yet")
		}
		// If only the acknowledgement was lost, the cloud has already published the
		// mailboxes while we were offline. Tell the open windows about them now.
		if len(done) > 0 && b.host() == host {
			list := b.boxesThere(ctx)
			for _, id := range done {
				for _, m := range Group(list, id) {
					b.hub.PublishLatest("mail.mailbox", m.ID, m)
				}
			}
		}
	}
}

// Tend looks after moves that were cut off, until ctx ends.
func (b *Both) Tend(ctx context.Context) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		b.finishMoves(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

type taker struct {
	b    *Both
	host string
}

func (t *taker) Host() string { return t.host }

func (t *taker) say(ctx context.Context, method string, args ...any) error {
	if t.host == "" || t.b.host() != t.host {
		return invalid("Atrium shows the chats of another place now, so this mailbox was not moved")
	}
	return none(ctx, t.b, method, args...)
}

func (t *taker) Hold(ctx context.Context, id string, bundle Bundle) error {
	return t.say(ctx, "HoldBoxes", id, bundle)
}

func (t *taker) Start(ctx context.Context, id string) error {
	err := t.say(ctx, "StartBoxes", id)
	// A retry after restarting can activate the group after the first mailbox list arrived.
	// Refresh on a lost acknowledgement too, as the cloud may already have started it.
	t.b.mu.Lock()
	if t.b.known.Host == t.host {
		t.b.known.at = time.Time{}
	}
	t.b.mu.Unlock()
	return err
}

// --- where something is ------------------------------------------------------------------------------

func (b *Both) has(ctx context.Context, table, id string) bool {
	var n int
	return b.db.r.QueryRowContext(ctx, `SELECT 1 FROM `+table+` WHERE id = ?`, id).Scan(&n) == nil
}

// boxAway says whether a mailbox is there. An unknown one is of this computer, which says that.
func (b *Both) boxAway(ctx context.Context, id string) bool {
	return id != "" && !b.has(ctx, "mailboxes", id) && slices.ContainsFunc(b.boxesThere(anywhere(ctx)), func(m Mailbox) bool { return m.ID == id })
}

// away says whether something with an id of its own is there: a folder, a message, a planned mail.
func (b *Both) away(ctx context.Context, table, id string) bool {
	if _, _, web := SplitWebID(id); web || id == "" || b.host() == "" || b.has(ctx, table, id) {
		return false
	}
	return len(b.boxesThere(anywhere(ctx))) > 0
}

func (b *Both) mailAway(ctx context.Context, id string) bool { return b.away(ctx, "messages", id) }

// split gives the ids of messages that are here and those that are there.
func (b *Both) split(ctx context.Context, ids []string) (local, there []string) {
	if b.host() == "" || len(b.boxesThere(anywhere(ctx))) == 0 {
		return ids, nil
	}
	for _, id := range ids {
		if b.mailAway(ctx, id) {
			there = append(there, id)
		} else {
			local = append(local, id)
		}
	}
	return local, there
}

// sides says which of the two a question about mailboxes, or one of them, is for.
func (b *Both) sides(ctx context.Context, mailboxID, folderID string) (local, there bool) {
	switch {
	case folderID != "":
		there = b.away(ctx, "folders", folderID)
		return !there, there
	case mailboxID != "":
		there = b.boxAway(ctx, mailboxID)
		return !there, there
	}
	return true, len(b.boxesThere(ctx)) > 0
}

// two asks both sides at the same time. What cannot be reached is left out, unless it was the only one.
func two[T any](local, there bool, here, away func() (T, error)) (l, t T, err error) {
	var wg sync.WaitGroup
	var hereErr, awayErr error
	if there {
		wg.Go(func() { t, awayErr = away() })
	}
	if local {
		l, hereErr = here()
	}
	wg.Wait()
	if local && errors.Is(awayErr, ErrOffline) {
		awayErr = nil
	}
	return l, t, cmp.Or(hereErr, awayErr)
}

func quick(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, listWait)
}

// merged is two for lists.
func merged[T any](ctx context.Context, b *Both, method string, here func() ([]T, error), order func(x, y T) int) ([]T, error) {
	l, t, err := two(true, len(b.boxesThere(ctx)) > 0, here, func() ([]T, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[[]T](ctx, b, method)
	})
	if err != nil || len(t) == 0 {
		return l, err
	}
	l = append(l, t...)
	slices.SortStableFunc(l, order)
	return l, nil
}

// --- mailboxes ----------------------------------------------------------------------------------------

// Mailboxes lists them all in the order of the person.
func (b *Both) Mailboxes(ctx context.Context) ([]Mailbox, error) {
	list, err := b.Service.Mailboxes(ctx)
	there := b.boxesThere(ctx)
	if err != nil || len(there) == 0 {
		return list, err
	}
	// One that moved a moment ago can be in both answers.
	list = slices.DeleteFunc(list, func(m Mailbox) bool {
		return slices.ContainsFunc(there, func(o Mailbox) bool { return o.ID == m.ID })
	})
	list = append(list, there...)
	slices.SortStableFunc(list, func(x, y Mailbox) int { return cmp.Or(x.Position-y.Position, strings.Compare(x.ID, y.ID)) })
	return byGroup(list), nil
}

// Mailbox gives one mailbox.
func (b *Both) Mailbox(ctx context.Context, id string) (Mailbox, error) {
	m, err := b.Service.Mailbox(ctx, id)
	if !errors.Is(err, ErrNotFound) {
		return m, err
	}
	for _, o := range b.boxesThere(ctx) {
		if o.ID == id {
			return o, nil
		}
	}
	return m, err
}

// Add adds a mailbox on this computer, and moves it on when that was asked. A shared one goes where the
// sign-in is.
func (b *Both) Add(ctx context.Context, n New) (*Mailbox, error) {
	if b.boxAway(ctx, n.SessionOf) {
		n.Password = ""
		return one[*Mailbox](ctx, b, "Add", n)
	}
	if err := b.freeThere(ctx, n); err != nil {
		return nil, err
	}
	m, err := b.Service.Add(ctx, n)
	if err != nil || !n.Cloud || m.SessionOf != "" {
		return m, err
	}
	return b.settle(ctx, m), nil
}

// settle moves a new mailbox to the followed Atrium. It works here already, so when that fails it stays.
func (b *Both) settle(ctx context.Context, m *Mailbox) *Mailbox {
	ctx = anywhere(context.WithoutCancel(ctx)) // the person may have closed the window
	err := CanMove(*m)
	if err == nil {
		if !b.CanMoveThere(ctx) {
			err = ErrNoMail
		} else {
			err = b.MoveThere(ctx, m.ID)
		}
	}
	out := *m
	if err != nil {
		if now, err := b.Service.Mailbox(ctx, m.ID); err == nil {
			out = now
		}
		out.Stays = sentence(err)
		return &out
	}
	if there, err := b.Mailbox(ctx, m.ID); err == nil {
		out = there
	}
	out.InCloud = true
	b.hub.PublishLatest("mail.mailbox", out.ID, out) // after the news that it left this computer
	return &out
}

func (b *Both) freeThere(ctx context.Context, n New) error {
	there := b.boxesThere(anywhere(ctx))
	if len(there) == 0 {
		return nil
	}
	m, err := prepare(n)
	if err == nil && slices.ContainsFunc(there, func(o Mailbox) bool { return o.Key() == m.Key() }) {
		return ErrDuplicate
	}
	return nil // what is wrong with it shows when it is added
}

// Update changes a mailbox.
func (b *Both) Update(ctx context.Context, id string, p Patch) (*Mailbox, error) {
	if len(b.boxesThere(anywhere(ctx))) == 0 {
		return b.Service.Update(ctx, id, p)
	}
	at := p.Position
	p.Position = nil
	update := func() (*Mailbox, error) {
		if b.boxAway(ctx, id) {
			return one[*Mailbox](ctx, b, "Update", id, p)
		}
		return b.Service.Update(ctx, id, p)
	}
	m, err := update()
	if err != nil || at == nil {
		return m, err
	}
	list, err := b.Mailboxes(anywhere(ctx))
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, o := range list {
		if o.ID != id {
			ids = append(ids, o.ID)
		}
	}
	ids = slices.Insert(ids, min(max(*at, 0), len(ids)), id)
	if err = none(anywhere(ctx), b, "Arrange", ids); err != nil {
		return nil, err
	}
	if err = b.Arrange(ctx, ids); err != nil {
		return nil, err
	}
	b.Heard("mail.mailbox")
	out, err := b.Mailbox(ctx, id)
	return &out, err
}

// Remove forgets a mailbox without planned mail.
func (b *Both) Remove(ctx context.Context, id string) error {
	if !b.boxAway(ctx, id) {
		return b.Service.Remove(ctx, id)
	}
	err := none(ctx, b, "Remove", id)
	b.Heard("mail.removed")
	return err
}

// Reconnect tries again now.
func (b *Both) Reconnect(ctx context.Context, id string) (*Mailbox, error) {
	if !b.boxAway(ctx, id) {
		return b.Service.Reconnect(ctx, id)
	}
	b.mu.Lock()
	b.known.quiet = time.Time{} // somebody asks for it
	b.mu.Unlock()
	return one[*Mailbox](ctx, b, "Reconnect", id)
}

// StartSignIn signs in at Microsoft with the browser of this computer, also for a mailbox there.
func (b *Both) StartSignIn(ctx context.Context, ask SignInAsk) (*SignIn, error) {
	if ask.Outlook != nil || ask.Destination != "" {
		return b.startOutlookMove(ctx, ask)
	}
	if !b.boxAway(ctx, ask.MailboxID) {
		if ask.MailboxID == "" {
			if err := b.freeThere(ctx, New{Provider: ProviderMicrosoft, Email: ask.Email}); err != nil {
				return nil, err
			}
		}
		if ask.MailboxID == "" && ask.Cloud {
			ask.added = b.settle
		}
		return b.Service.StartSignIn(ctx, ask)
	}
	group := Group(b.boxesThere(anywhere(ctx)), ask.MailboxID)
	if len(group) == 0 {
		return nil, ErrNotFound
	}
	owner := group[0]
	if owner.Provider != ProviderMicrosoft {
		return nil, invalid("This mailbox does not sign in at Microsoft")
	}
	return b.startSignIn(ctx, SignInAsk{Email: owner.Username, Name: owner.Name, MailboxID: owner.ID},
		func(ctx context.Context, who string, g grant, access string, expires int) (*Mailbox, error) {
			return one[*Mailbox](ctx, b, "RenewSignIn", owner.ID, who, g, access, expires)
		}, len(group) > 1)
}

// --- folders ------------------------------------------------------------------------------------------

// Folders lists the folders of a mailbox.
func (b *Both) Folders(ctx context.Context, id string) ([]Folder, error) {
	if b.boxAway(ctx, id) {
		return one[[]Folder](ctx, b, "Folders", id)
	}
	return b.Service.Folders(ctx, id)
}

// NewFolder makes one.
func (b *Both) NewFolder(ctx context.Context, mailboxID, parentID, name string) (Folder, error) {
	if b.boxAway(ctx, mailboxID) {
		return one[Folder](ctx, b, "NewFolder", mailboxID, parentID, name)
	}
	return b.Service.NewFolder(ctx, mailboxID, parentID, name)
}

// RenameFolder gives a folder another name.
func (b *Both) RenameFolder(ctx context.Context, mailboxID, id, name string) (Folder, error) {
	if b.boxAway(ctx, mailboxID) {
		return one[Folder](ctx, b, "RenameFolder", mailboxID, id, name)
	}
	return b.Service.RenameFolder(ctx, mailboxID, id, name)
}

// CheckRemoval says what happens when a folder is removed.
func (b *Both) CheckRemoval(ctx context.Context, mailboxID, id string) (Removal, error) {
	if b.boxAway(ctx, mailboxID) {
		return one[Removal](ctx, b, "CheckRemoval", mailboxID, id)
	}
	return b.Service.CheckRemoval(ctx, mailboxID, id)
}

// RemoveFolder removes one.
func (b *Both) RemoveFolder(ctx context.Context, mailboxID string, seen Removal) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "RemoveFolder", mailboxID, seen)
	}
	return b.Service.RemoveFolder(ctx, mailboxID, seen)
}

// --- lists --------------------------------------------------------------------------------------------

func later(x, y Message) int { return cmp.Or(cmp.Compare(y.sort, x.sort), strings.Compare(y.ID, x.ID)) }

// List gives a page of the mail of both.
func (b *Both) List(ctx context.Context, q Query) (*Page, error) {
	local, there := b.sides(ctx, q.MailboxID, q.FolderID)
	if !there {
		return b.Service.List(ctx, q)
	}
	if q.Limit <= 0 {
		q.Limit = 50
	}
	q.Limit = min(q.Limit, 200)
	// The place of the last message of the page before is only known where that message is.
	if q.BeforeID != "" {
		var at int64
		if b.db.r.QueryRowContext(ctx, `SELECT sort FROM messages WHERE id = ?`, q.BeforeID).Scan(&at) == nil {
			q.Before = at
		} else if at, err := b.db.webSort(ctx, q.BeforeID, q.Before); err == nil {
			q.Before = at
		}
		b.mu.Lock()
		if at, ok := b.places[q.BeforeID]; ok {
			q.Before = at
		}
		b.mu.Unlock()
	}
	l, t, err := two(local, true, func() (*Page, error) { return b.Service.List(ctx, q) }, func() (*Page, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[*Page](ctx, b, "List", q)
	})
	if err != nil {
		return nil, err
	}
	if t == nil {
		return l, nil
	}
	b.mu.Lock()
	if len(b.places) > maxPlaces {
		b.places = map[string]int64{}
	}
	for i := range t.Messages {
		m := &t.Messages[i]
		if m.place(); m.sort != m.Date {
			b.places[m.ID] = m.sort
		}
	}
	b.mu.Unlock()
	if l == nil {
		return t, nil
	}
	return joined(l, t, q.Limit), nil
}

func joined(l, t *Page, limit int) *Page {
	out := &Page{Messages: append(l.Messages, t.Messages...), More: l.More || t.More}
	slices.SortStableFunc(out.Messages, later)
	if len(out.Messages) > limit {
		out.Messages, out.More = out.Messages[:limit], true
	}
	return out
}

// Refresh gets what is new. One side that does not answer is no reason to say that it failed.
func (b *Both) Refresh(ctx context.Context, q Query) error {
	local, there := b.sides(ctx, q.MailboxID, q.FolderID)
	if !there {
		return b.Service.Refresh(ctx, q)
	}
	return b.eitherDoes(local, func() error { return b.Service.Refresh(ctx, q) }, func() error { return none(ctx, b, "Refresh", q) })
}

func (b *Both) eitherDoes(local bool, here, away func() error) error {
	var hereErr, awayErr error
	var wg sync.WaitGroup
	wg.Go(func() { awayErr = away() })
	if local {
		hereErr = here()
	}
	wg.Wait()
	if local && (hereErr == nil || awayErr == nil) {
		return nil
	}
	return errors.Join(hereErr, awayErr)
}

// Older gets older messages and says how many came in.
func (b *Both) Older(ctx context.Context, q Query) (int, error) {
	local, there := b.sides(ctx, q.MailboxID, q.FolderID)
	l, t, err := two(local, there, func() (int, error) { return b.Service.Older(ctx, q) }, func() (int, error) { return one[int](ctx, b, "Older", q) })
	if l+t > 0 {
		err = nil
	}
	return l + t, err
}

// SearchServers looks on the mail servers, and says which could not be searched.
func (b *Both) SearchServers(ctx context.Context, q Query) ([]Unsearched, error) {
	local, there := b.sides(ctx, q.MailboxID, q.FolderID)
	l, t, err := two(local, there, func() ([]Unsearched, error) { return b.Service.SearchServers(ctx, q) }, func() ([]Unsearched, error) {
		list, err := one[[]Unsearched](ctx, b, "SearchServers", q)
		if errors.Is(err, ErrUnreached) {
			for _, m := range b.boxesThere(ctx) {
				if q.MailboxID == "" || q.MailboxID == m.ID {
					list = append(list, Unsearched{MailboxID: m.ID, Name: m.Name, Error: ErrUnreached.Error()})
				}
			}
			err = nil
		}
		for i := range list {
			list[i].Err = errors.New(list[i].Error)
		}
		return list, err
	})
	return append(l, t...), err
}

// Files searches the files of all mail.
func (b *Both) Files(ctx context.Context, q FileQuery) (*FilePage, error) {
	local, there := b.sides(ctx, q.MailboxID, "")
	if !there {
		return b.Service.Files(ctx, q)
	}
	if q.Limit <= 0 {
		q.Limit = 50
	}
	q.Limit = min(q.Limit, 200)
	l, t, err := two(local, true, func() (*FilePage, error) { return b.Service.Files(ctx, q) }, func() (*FilePage, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[*FilePage](ctx, b, "Files", q)
	})
	if err != nil || t == nil {
		return l, err
	}
	if l == nil {
		return t, nil
	}
	out := &FilePage{Files: append(l.Files, t.Files...), More: l.More || t.More}
	slices.SortStableFunc(out.Files, func(x, y FoundFile) int {
		return cmp.Or(cmp.Compare(y.Date, x.Date), strings.Compare(y.MessageID, x.MessageID))
	})
	end := min(q.Limit, len(out.Files))
	for end > 0 && end < len(out.Files) && out.Files[end].MessageID == out.Files[end-1].MessageID {
		end++ // a message is never split over two pages
	}
	if end < len(out.Files) {
		out.Files, out.More = out.Files[:end], true
	}
	return out, nil
}

// Overview is the start of a day, of both.
func (b *Both) Overview(ctx context.Context) (*Overview, error) {
	l, t, err := two(true, len(b.boxesThere(ctx)) > 0, func() (*Overview, error) { return b.Service.Overview(ctx) }, func() (*Overview, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[*Overview](ctx, b, "Overview")
	})
	if err != nil {
		return nil, err
	}
	if t == nil {
		for _, m := range b.boxesThere(ctx) { // it did not answer
			l.Trouble = append(l.Trouble, TroublePart{MailboxID: m.ID, Text: m.Name + ": " + ErrUnreached.Error()})
		}
		return l, nil
	}
	for i := range t.Unread.Messages {
		t.Unread.Messages[i].place()
	}
	l.Unread.Total += t.Unread.Total
	l.Unread.Lists += t.Unread.Lists
	l.Unread.Mailboxes = append(l.Unread.Mailboxes, t.Unread.Mailboxes...)
	l.Unread.Messages = joined(&Page{Messages: l.Unread.Messages}, &Page{Messages: t.Unread.Messages}, 15).Messages
	l.Waiting.Open += t.Waiting.Open
	l.Waiting.Due = append(l.Waiting.Due, t.Waiting.Due...)
	slices.SortStableFunc(l.Waiting.Due, byDue)
	l.Planned = append(l.Planned, t.Planned...)
	slices.SortStableFunc(l.Planned, bySend)
	l.Snoozed.Total += t.Snoozed.Total
	l.Snoozed.Today = append(l.Snoozed.Today, t.Snoozed.Today...)
	slices.SortStableFunc(l.Snoozed.Today, byReturn)
	l.Today.Received += t.Today.Received
	l.Today.Sent += t.Today.Sent
	l.Today.Starred += t.Today.Starred
	l.Trouble = append(l.Trouble, t.Trouble...)
	return l, nil
}

func byDue(x, y FollowUp) int { return cmp.Or(cmp.Compare(x.Due, y.Due), strings.Compare(x.ID, y.ID)) }
func bySend(x, y Planned) int {
	return cmp.Or(cmp.Compare(x.SendAt, y.SendAt), strings.Compare(x.ID, y.ID))
}
func byReturn(x, y Message) int { return cmp.Compare(x.SnoozedUntil, y.SnoozedUntil) }

// Newsletters lists the mailing lists.
func (b *Both) Newsletters(ctx context.Context, mailboxID string) ([]Newsletter, error) {
	local, there := b.sides(ctx, mailboxID, "")
	l, t, err := two(local, there, func() ([]Newsletter, error) { return b.Service.Newsletters(ctx, mailboxID) }, func() ([]Newsletter, error) {
		return one[[]Newsletter](ctx, b, "Newsletters", mailboxID)
	})
	if len(t) == 0 {
		return l, err
	}
	l = append(l, t...)
	slices.SortStableFunc(l, func(x, y Newsletter) int { return y.Count - x.Count })
	return l, err
}

// Snoozed lists what is out of the inbox.
func (b *Both) Snoozed(ctx context.Context) ([]Message, error) {
	return merged(ctx, b, "Snoozed", func() ([]Message, error) { return b.Service.Snoozed(ctx) }, byReturn)
}

// FollowUps lists the reminders.
func (b *Both) FollowUps(ctx context.Context) ([]FollowUp, error) {
	return merged(ctx, b, "FollowUps", func() ([]FollowUp, error) { return b.Service.FollowUps(ctx) }, byDue)
}

// Outbox lists what waits to be sent.
func (b *Both) Outbox(ctx context.Context) ([]Planned, error) {
	return merged(ctx, b, "Outbox", func() ([]Planned, error) { return b.Service.Outbox(ctx) }, bySend)
}

// Suggest finds people to write to.
func (b *Both) Suggest(ctx context.Context, text string, limit int) ([]Known, error) {
	there := b.boxesThere(ctx)
	if len(there) == 0 {
		return b.Service.Suggest(ctx, text, limit)
	}
	if limit <= 0 {
		limit = 8
	}
	limit = min(limit, 50)
	l, t, err := two(true, true, func() ([]ScoredPerson, error) { return b.Service.Scored(ctx, text, limit) }, func() ([]ScoredPerson, error) {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Second) // somebody is typing
		defer cancel()
		return one[[]ScoredPerson](ctx, b, "Scored", text, limit)
	})
	if err != nil {
		return nil, err
	}
	own := map[string]bool{}
	list, err := b.Mailboxes(anywhere(ctx))
	if err != nil {
		return nil, err
	}
	for _, m := range list {
		own[strings.ToLower(m.Email)] = true
	}
	at := map[string]int{}
	var all []ScoredPerson
	for _, p := range append(l, t...) {
		key := strings.ToLower(p.Known.Email)
		if own[key] {
			continue
		}
		i, had := at[key]
		if !had {
			at[key] = len(all)
			all = append(all, p)
			continue
		}
		k := &all[i]
		k.Score += p.Score
		k.Known.Sent += p.Known.Sent
		k.Known.Received += p.Known.Received
		k.Known.Last = max(k.Known.Last, p.Known.Last)
		if k.Known.Name == "" || strings.EqualFold(k.Known.Name, k.Known.Email) {
			k.Known.Name = p.Known.Name
		}
	}
	slices.SortStableFunc(all, func(x, y ScoredPerson) int { return cmp.Compare(y.Score, x.Score) })
	out := []Known{}
	for _, p := range all[:min(limit, len(all))] {
		out = append(out, p.Known)
	}
	return out, nil
}

// Person gives what there is of one address.
func (b *Both) Person(ctx context.Context, email string) (*Person, error) {
	l, t, err := two(true, len(b.boxesThere(ctx)) > 0, func() (*Person, error) { return b.Service.Person(ctx, email) }, func() (*Person, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[*Person](ctx, b, "Person", email)
	})
	if err != nil || t == nil {
		return l, err
	}
	l.Name = cmp.Or(l.Name, t.Name)
	l.Received += t.Received
	l.Sent += t.Sent
	l.Unread += t.Unread
	if l.First == 0 || t.First != 0 && t.First < l.First {
		l.First = t.First
	}
	l.Last = max(l.Last, t.Last)
	l.Mailboxes = append(l.Mailboxes, t.Mailboxes...)
	l.Files = append(l.Files, t.Files...)
	slices.SortStableFunc(l.Files, func(x, y FoundFile) int { return cmp.Compare(y.Date, x.Date) })
	l.Files = l.Files[:min(len(l.Files), maxShared)]
	l.Messages = append(l.Messages, t.Messages...)
	slices.SortStableFunc(l.Messages, func(x, y Message) int { return cmp.Compare(y.Date, x.Date) })
	l.Messages = l.Messages[:min(len(l.Messages), 20)]
	return l, nil
}

// --- one message ---------------------------------------------------------------------------------------

// Get gives a message with its text.
func (b *Both) Get(ctx context.Context, id string) (*Message, error) {
	if b.mailAway(ctx, id) {
		return one[*Message](ctx, b, "Get", id)
	}
	return b.Service.Get(ctx, id)
}

// HTML gives the cleaned HTML of a message. It is always cleaned here, because the addresses of the
// pictures are those of this computer.
func (b *Both) HTML(ctx context.Context, id, dark string, inline func(part string) string) (body string, remote bool, err error) {
	if !b.mailAway(ctx, id) {
		return b.Service.HTML(ctx, id, dark, inline)
	}
	m, err := b.Get(ctx, id)
	if err != nil {
		return "", false, err
	}
	body, remote = m.page(dark, inline)
	return body, remote, nil
}

// InJunk says whether a message is with the junk.
func (b *Both) InJunk(ctx context.Context, m *Message) bool {
	if m.Web || !b.mailAway(ctx, m.ID) {
		return b.Service.InJunk(ctx, m)
	}
	junk, err := one[bool](ctx, b, "Junk", m.ID)
	return junk || err != nil
}

// File downloads a file of a message.
func (b *Both) File(ctx context.Context, id, part string) (*Attachment, []byte, error) {
	if !b.mailAway(ctx, id) {
		return b.Service.File(ctx, id, part)
	}
	r, err := b.ask(ctx, "File", id, part)
	if err != nil {
		return nil, nil, err
	}
	if err = errorOf(r.Code, r.Message); err != nil {
		return nil, nil, err
	}
	var a *Attachment
	var raw []byte
	if len(r.Results) != 2 || json.Unmarshal(r.Results[0], &a) != nil || json.Unmarshal(r.Results[1], &raw) != nil || a == nil {
		return nil, nil, errors.New("the answer makes no sense")
	}
	return a, raw, nil
}

// FileNamed finds a file of a message by its name. For a message there it looks in what Get gives, so
// that it also works with an older version there.
func (b *Both) FileNamed(ctx context.Context, id, name string) (messageID, part string, err error) {
	if !b.mailAway(ctx, id) {
		return b.Service.FileNamed(ctx, id, name)
	}
	m, err := b.Get(ctx, id)
	if err != nil {
		return "", "", err
	}
	return fileNamed([]Message{*m}, name, false)
}

// EditHTML gives a message as the editor needs it.
func (b *Both) EditHTML(ctx context.Context, id string) (string, error) {
	if b.mailAway(ctx, id) {
		return one[string](ctx, b, "EditHTML", id)
	}
	return b.Service.EditHTML(ctx, id)
}

// Glance is the part of Insight that is known at once.
func (b *Both) Glance(ctx context.Context, id string) (*Insight, error) {
	if b.mailAway(ctx, id) {
		return one[*Insight](ctx, b, "Glance", id)
	}
	return b.Service.Glance(ctx, id)
}

// Insight says what is worth knowing about a message.
func (b *Both) Insight(ctx context.Context, id string) (*Insight, error) {
	if b.mailAway(ctx, id) {
		return one[*Insight](ctx, b, "Insight", id)
	}
	return b.Service.Insight(ctx, id)
}

// SetFine says that a message with warnings is fine, or takes that back.
func (b *Both) SetFine(ctx context.Context, id string, on bool) error {
	if b.mailAway(ctx, id) {
		return none(ctx, b, "SetFine", id, on)
	}
	return b.Service.SetFine(ctx, id, on)
}

// Invite reads the invitation in a message.
func (b *Both) Invite(ctx context.Context, id string) (*Invite, error) {
	if b.mailAway(ctx, id) {
		return one[*Invite](ctx, b, "Invite", id)
	}
	return b.Service.Invite(ctx, id)
}

// AnswerInvite answers it.
func (b *Both) AnswerInvite(ctx context.Context, id, said, lang string, again bool) (*Invite, error) {
	if b.mailAway(ctx, id) {
		return surely(ctx, b, "It is not certain whether your answer was sent. Look in your sent mail before you try again", func() (*Invite, error) {
			return one[*Invite](ctx, b, "AnswerInvite", id, said, lang, again)
		})
	}
	return b.Service.AnswerInvite(ctx, id, said, lang, again)
}

// Conversation gives the mail around a message.
func (b *Both) Conversation(ctx context.Context, id string, server bool) ([]Part, error) {
	if b.mailAway(ctx, id) {
		return one[[]Part](ctx, b, "Conversation", id, server)
	}
	return b.Service.Conversation(ctx, id, server)
}

// PlanLeave says how a mailing list can be left.
func (b *Both) PlanLeave(ctx context.Context, id string) (*Leaving, error) {
	if b.mailAway(ctx, id) {
		return one[*Leaving](ctx, b, "PlanLeave", id)
	}
	return b.Service.PlanLeave(ctx, id)
}

// Leave leaves a mailing list.
func (b *Both) Leave(ctx context.Context, id, way string) (*Leaving, error) {
	if b.mailAway(ctx, id) {
		return one[*Leaving](ctx, b, "Leave", id, way)
	}
	return b.Service.Leave(ctx, id, way)
}

// Opened remembers that a person opened a message.
func (b *Both) Opened(ctx context.Context, id string) {
	if !b.mailAway(ctx, id) {
		b.Service.Opened(ctx, id)
		return
	}
	go func() { _ = none(context.WithoutCancel(ctx), b, "Opened", id) }()
}

// Follow asks for a reminder about a sent message.
func (b *Both) Follow(ctx context.Context, id string, days int) (*FollowUp, error) {
	if b.mailAway(ctx, id) {
		return one[*FollowUp](ctx, b, "Follow", id, days)
	}
	return b.Service.Follow(ctx, id, days)
}

// Refollow gives a reminder more time.
func (b *Both) Refollow(ctx context.Context, id string, days int) (*FollowUp, error) {
	if b.away(ctx, "followups", id) {
		return one[*FollowUp](ctx, b, "Refollow", id, days)
	}
	return b.Service.Refollow(ctx, id, days)
}

// Unfollow takes a reminder away.
func (b *Both) Unfollow(ctx context.Context, id string) error {
	if b.away(ctx, "followups", id) {
		return none(ctx, b, "Unfollow", id)
	}
	return b.Service.Unfollow(ctx, id)
}

// --- many messages ---------------------------------------------------------------------------------------

// each does something with the messages of both sides, and gives all errors. Messages that are gone are
// only an error when nothing is left.
func (b *Both) onEach(ctx context.Context, ids []string, here, away func(ids []string) error) error {
	local, there := b.split(ctx, ids)
	if len(there) == 0 {
		return here(ids)
	}
	if len(local) == 0 {
		return away(there)
	}
	if len(ids) > maxBulk {
		return invalid("Choose 1 to %d messages", maxBulk)
	}
	var awayErr error
	var wg sync.WaitGroup
	wg.Go(func() { awayErr = away(there) })
	hereErr := here(local)
	wg.Wait()
	if errors.Is(hereErr, ErrNotFound) != errors.Is(awayErr, ErrNotFound) {
		if errors.Is(hereErr, ErrNotFound) {
			hereErr = nil
		} else {
			awayErr = nil
		}
	}
	return errors.Join(hereErr, awayErr)
}

// Mark sets messages as read or unread, or puts a star on them.
func (b *Both) Mark(ctx context.Context, ids []string, unread, starred *bool) error {
	return b.onEach(ctx, ids, func(ids []string) error { return b.Service.Mark(ctx, ids, unread, starred) },
		func(ids []string) error { return none(ctx, b, "Mark", ids, unread, starred) })
}

// Move puts messages in a folder.
func (b *Both) Move(ctx context.Context, ids []string, role, folderID string) error {
	return b.onEach(ctx, ids, func(ids []string) error { return b.Service.Move(ctx, ids, role, folderID) },
		func(ids []string) error {
			if folderID != "" && b.has(ctx, "folders", folderID) {
				return invalid("Mail can only move within its own mailbox")
			}
			return none(ctx, b, "Move", ids, role, folderID)
		})
}

// Snooze takes messages out of the inbox until a moment.
func (b *Both) Snooze(ctx context.Context, ids []string, until int64) error {
	return b.onEach(ctx, ids, func(ids []string) error { return b.Service.Snooze(ctx, ids, until) },
		func(ids []string) error { return none(ctx, b, "Snooze", ids, until) })
}

// Unsnooze puts them back now.
func (b *Both) Unsnooze(ctx context.Context, ids []string) error {
	return b.onEach(ctx, ids, func(ids []string) error { return b.Service.Unsnooze(ctx, ids) },
		func(ids []string) error { return none(ctx, b, "Unsnooze", ids) })
}

// Unread gives which of these messages are still there and unread.
func (b *Both) Unread(ctx context.Context, ids []string) ([]string, error) {
	local, there := b.split(ctx, ids)
	l, t, err := two(true, len(there) > 0, func() ([]string, error) { return b.Service.Unread(ctx, local) }, func() ([]string, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[[]string](ctx, b, "Unread", there)
	})
	if len(there) > 0 && t == nil && err == nil {
		t = there // not known: a notification stays
	}
	return append(l, t...), err
}

// --- writing -----------------------------------------------------------------------------------------------

// surely does something that sends. When the answer gets lost nobody knows whether it was done, and the
// person has to hear that. So it first looks whether there is a connection at all.
func surely[T any](ctx context.Context, b *Both, doubtful string, do func() (T, error)) (out T, err error) {
	wait, cancel := quick(ctx)
	defer cancel()
	if _, err = one[[]Mailbox](wait, b, "Mailboxes"); err != nil {
		return out, err
	}
	out, err = do()
	if errors.Is(err, ErrUnreached) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return out, &doubt{doubtful}
	}
	return out, err
}

const (
	doubtSent    = "The connection to the Cloud was lost while sending; look in your sent mail before you try again"
	doubtPlanned = "The connection to the Cloud was lost; look at your planned mail before you try again"
)

// gather makes a mail complete for the side that sends it: what it answers and passes on can be on the
// other one. It says whether the mail goes out there.
func (b *Both) gather(ctx context.Context, out Outgoing) (Outgoing, bool, error) {
	if len(b.boxesThere(anywhere(ctx))) == 0 {
		return out, false, nil
	}
	if out.MailboxID == "" && out.ReplyTo != "" {
		m, err := b.Get(ctx, out.ReplyTo)
		if err != nil {
			return out, false, err
		}
		out.MailboxID = m.MailboxID
	}
	there := b.boxAway(ctx, out.MailboxID)
	if out.ReplyTo != "" && b.elsewhere(ctx, out.ReplyTo, there) {
		m, err := b.Get(ctx, out.ReplyTo)
		if err != nil {
			return out, there, err
		}
		if out.thread == nil {
			out.thread = &thread{m.messageID, m.chain()}
		}
		out.ReplyTo = ""
	}
	if out.DraftID != "" && b.elsewhere(ctx, out.DraftID, there) {
		m, err := b.Get(ctx, out.DraftID)
		if err == nil && m.inReplyTo != "" && out.thread == nil {
			out.thread = &thread{m.inReplyTo, m.references}
		}
		out.DraftID = ""
	}
	if out.Forward != "" && b.elsewhere(ctx, out.Forward, there) {
		full, err := b.TakeForward(ctx, out)
		if err != nil {
			return out, there, err
		}
		out.Files, out.Forward = full.Files, ""
	}
	return out, there, nil
}

// elsewhere says whether a message is on the other side than the mailbox that sends. One that nobody
// knows is left to the side that sends.
func (b *Both) elsewhere(ctx context.Context, id string, there bool) bool {
	if there {
		_, _, web := SplitWebID(id)
		return web || b.has(ctx, "messages", id)
	}
	return b.mailAway(ctx, id)
}

// Validate checks a mail without sending it.
func (b *Both) Validate(ctx context.Context, out Outgoing, draft bool) (Outgoing, error) {
	if out.MailboxID == "" && out.ReplyTo != "" && b.mailAway(ctx, out.ReplyTo) {
		if m, err := b.Get(ctx, out.ReplyTo); err == nil {
			out.MailboxID = m.MailboxID
		}
	}
	if b.boxAway(ctx, out.MailboxID) {
		if m, err := b.Mailbox(ctx, out.MailboxID); err == nil {
			return validate(m, out, draft)
		}
	}
	return b.Service.Validate(ctx, out, draft)
}

// Send sends a mail now.
func (b *Both) Send(ctx context.Context, out Outgoing) error {
	out, there, err := b.gather(ctx, out)
	if err != nil {
		return err
	}
	if !there {
		return b.Service.Send(ctx, out)
	}
	_, err = surely(ctx, b, doubtSent, func() (struct{}, error) { return struct{}{}, none(ctx, b, "Send", out) })
	return err
}

// SaveDraft keeps a mail with the drafts.
func (b *Both) SaveDraft(ctx context.Context, out Outgoing) (string, error) {
	out, there, err := b.gather(ctx, out)
	if err != nil {
		return "", err
	}
	if there {
		return one[string](ctx, b, "SaveDraft", out)
	}
	return b.Service.SaveDraft(ctx, out)
}

// ReplaceDraft puts a new version in the place of a draft.
func (b *Both) ReplaceDraft(ctx context.Context, id string, out Outgoing) (Outgoing, string, error) {
	if !b.mailAway(ctx, id) {
		return b.Service.ReplaceDraft(ctx, id, out)
	}
	r, err := b.ask(ctx, "ReplaceDraft", id, out)
	if err != nil {
		return out, "", err
	}
	var saved Outgoing
	var newID string
	if len(r.Results) == 2 && fromWire(r.Results[0], &saved) == nil && json.Unmarshal(r.Results[1], &newID) == nil {
		out = saved
	}
	return out, newID, errorOf(r.Code, r.Message)
}

// Schedule puts a mail in the outbox.
func (b *Both) Schedule(ctx context.Context, out Outgoing, at int64) (*Planned, error) {
	out, there, err := b.gather(ctx, out)
	if err != nil {
		return nil, err
	}
	if !there {
		return b.Service.Schedule(ctx, out, at)
	}
	return surely(ctx, b, doubtPlanned, func() (*Planned, error) { return one[*Planned](ctx, b, "Schedule", out, at) })
}

// Prepare puts a mail in the outbox to look at first.
func (b *Both) Prepare(ctx context.Context, out Outgoing) (*Planned, error) {
	out, there, err := b.gather(ctx, out)
	if err != nil {
		return nil, err
	}
	if !there {
		return b.Service.Prepare(ctx, out)
	}
	return surely(ctx, b, doubtPlanned, func() (*Planned, error) { return one[*Planned](ctx, b, "Prepare", out) })
}

// Finish puts the signature and the old mail under a text.
func (b *Both) Finish(ctx context.Context, out Outgoing, quote bool) (string, error) {
	return finish(ctx, b, out, quote)
}

// Forwarded puts the text of a mail that is passed on below what somebody wrote.
func (b *Both) Forwarded(ctx context.Context, id, text string) (string, error) {
	return forwardText(ctx, b, id, text)
}

// TakeForward gets the files of the mail that is passed on.
func (b *Both) TakeForward(ctx context.Context, out Outgoing) (Outgoing, error) {
	if !b.mailAway(ctx, out.Forward) {
		return b.Service.TakeForward(ctx, out)
	}
	return one[Outgoing](ctx, b, "TakeForward", out)
}

// OutboxItem gives one mail of the outbox.
func (b *Both) OutboxItem(ctx context.Context, id string) (*Planned, error) {
	if b.away(ctx, "outbox", id) {
		return one[*Planned](ctx, b, "OutboxItem", id)
	}
	return b.Service.OutboxItem(ctx, id)
}

// ChangePlanned changes a mail that was not sent yet. From a mailbox of the other side it becomes a new
// one there, with another id.
func (b *Both) ChangePlanned(ctx context.Context, id string, p PlannedPatch) (*Planned, error) {
	if len(b.boxesThere(anywhere(ctx))) == 0 {
		return b.Service.ChangePlanned(ctx, id, p)
	}
	there := b.away(ctx, "outbox", id)
	if p.Mail != nil && p.Mail.MailboxID != "" && b.boxAway(ctx, p.Mail.MailboxID) != there {
		return b.replant(ctx, id, p, there)
	}
	if p.Mail != nil {
		if p.Mail.MailboxID == "" {
			old, err := b.OutboxItem(ctx, id)
			if err != nil {
				return nil, err
			}
			p.Mail.MailboxID = old.MailboxID
		}
		full, _, err := b.gather(ctx, *p.Mail)
		if err != nil {
			return nil, err
		}
		p.Mail = &full
	}
	if there {
		return one[*Planned](ctx, b, "ChangePlanned", id, p)
	}
	return b.Service.ChangePlanned(ctx, id, p)
}

func (b *Both) replant(ctx context.Context, id string, p PlannedPatch, there bool) (*Planned, error) {
	old, err := b.OutboxItem(ctx, id)
	switch {
	case err != nil:
		return nil, err
	case p.Rev != 0 && p.Rev != old.Rev:
		return nil, invalid("This mail was changed in the meantime")
	case p.Review && old.State != OutReview:
		return nil, invalid("This mail is not waiting to be looked at any more: the user sent it or gave it a time")
	case old.State == OutSending || old.State == OutUnsure:
		return nil, invalid("It is not certain whether this mail was sent, so it stays with its mailbox")
	}
	var files []OutputFile
	if there {
		files, err = one[[]OutputFile](ctx, b, "PlannedData", id)
	} else {
		files, err = b.PlannedData(ctx, id)
	}
	if err != nil {
		return nil, err
	}
	out := *p.Mail
	var kept []OutputFile
	for i, f := range files {
		if p.KeepFiles == nil || slices.Contains(*p.KeepFiles, i) {
			kept = append(kept, f)
		}
	}
	out.Files = append(kept, out.Files...)
	var planted *Planned
	switch {
	case p.SendAt != nil:
		planted, err = b.Schedule(ctx, out, *p.SendAt)
	case old.State == OutReview:
		planted, err = b.Prepare(ctx, out)
	default:
		planted, err = b.Schedule(ctx, out, old.SendAt)
	}
	if err != nil {
		return nil, err
	}
	if err = b.CancelPlanned(ctx, id, false); err != nil {
		// Twice is worse than not at all: the old one is still there, so the new one goes.
		return nil, errors.Join(err, b.CancelPlanned(context.WithoutCancel(ctx), planted.ID, false))
	}
	return planted, nil
}

// CancelPlanned takes a mail out of the outbox.
func (b *Both) CancelPlanned(ctx context.Context, id string, draft bool) error {
	if b.away(ctx, "outbox", id) {
		return none(ctx, b, "CancelPlanned", id, draft)
	}
	return b.Service.CancelPlanned(ctx, id, draft)
}

// SendPlanned sends a mail of the outbox now.
func (b *Both) SendPlanned(ctx context.Context, id string, rev int64) error {
	if !b.away(ctx, "outbox", id) {
		return b.Service.SendPlanned(ctx, id, rev)
	}
	_, err := surely(ctx, b, doubtPlanned, func() (struct{}, error) { return struct{}{}, none(ctx, b, "SendPlanned", id, rev) })
	return err
}

// --- signatures ------------------------------------------------------------------------------------------------

// Signature gives the signature of a mailbox.
func (b *Both) Signature(ctx context.Context, mailboxID string) (Signature, error) {
	if b.boxAway(ctx, mailboxID) {
		return one[Signature](ctx, b, "Signature", mailboxID)
	}
	return b.Service.Signature(ctx, mailboxID)
}

// SetSignature stores the text of it.
func (b *Both) SetSignature(ctx context.Context, mailboxID, text string) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "SetSignature", mailboxID, text)
	}
	return b.Service.SetSignature(ctx, mailboxID, text)
}

// EditSignature stores what the editor made of it.
func (b *Both) EditSignature(ctx context.Context, mailboxID, source string) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "EditSignature", mailboxID, source)
	}
	return b.Service.EditSignature(ctx, mailboxID, source)
}

// FormattedSignature stores one with formatting.
func (b *Both) FormattedSignature(ctx context.Context, mailboxID, text, page string) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "FormattedSignature", mailboxID, text, page)
	}
	return b.Service.FormattedSignature(ctx, mailboxID, text, page)
}

// PlainSignature takes the formatting away.
func (b *Both) PlainSignature(ctx context.Context, mailboxID string) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "PlainSignature", mailboxID)
	}
	return b.Service.PlainSignature(ctx, mailboxID)
}

// SetSignaturePicture stores the picture of it.
func (b *Both) SetSignaturePicture(ctx context.Context, mailboxID string, p *Picture) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "SetSignaturePicture", mailboxID, p)
	}
	return b.Service.SetSignaturePicture(ctx, mailboxID, p)
}

// SignatureFromSent takes over the one of the newest sent mail.
func (b *Both) SignatureFromSent(ctx context.Context, mailboxID string) error {
	if b.boxAway(ctx, mailboxID) {
		return none(ctx, b, "SignatureFromSent", mailboxID)
	}
	return b.Service.SignatureFromSent(ctx, mailboxID)
}

// FindSignature finds the signature in a message, which can be on the other side.
func (b *Both) FindSignature(ctx context.Context, mailboxID, id, start string) (Signature, error) {
	if !b.mailAway(ctx, id) && !b.boxAway(ctx, mailboxID) {
		return b.Service.FindSignature(ctx, mailboxID, id, start)
	}
	if _, err := b.Mailbox(ctx, mailboxID); err != nil {
		return Signature{}, err
	}
	m, err := b.Get(ctx, id)
	if err != nil {
		return Signature{}, err
	}
	if b.mailAway(ctx, id) {
		return one[Signature](ctx, b, "FindSignature", m.MailboxID, id, start)
	}
	return b.Service.FindSignature(ctx, m.MailboxID, id, start)
}

// SignatureFromMail takes over the signature in a message.
func (b *Both) SignatureFromMail(ctx context.Context, mailboxID, id, start string) error {
	s, err := b.FindSignature(ctx, mailboxID, id, start)
	if err != nil {
		return err
	}
	return b.FormattedSignature(ctx, mailboxID, s.Text, s.HTML)
}

// --- rules --------------------------------------------------------------------------------------------------------

// placed lists the rules of both in the order in which they work. One for all mailboxes is in both places
// with the same id.
func (b *Both) placed(ctx context.Context) ([]Placed, error) {
	list, err := merged(ctx, b, "PlacedRules", func() ([]Placed, error) { return b.Service.PlacedRules(ctx) }, func(x, y Placed) int {
		return cmp.Or(x.Position-y.Position, strings.Compare(x.Rule.ID, y.Rule.ID))
	})
	seen := map[string]bool{}
	return slices.DeleteFunc(list, func(p Placed) bool {
		had := seen[p.Rule.ID]
		seen[p.Rule.ID] = true
		return had
	}), err
}

// Rules lists the rules.
func (b *Both) Rules(ctx context.Context) ([]Rule, error) {
	list, err := b.placed(ctx)
	out := make([]Rule, len(list))
	for i, p := range list {
		out[i] = p.Rule
	}
	return out, err
}

// Rule gives one rule.
func (b *Both) Rule(ctx context.Context, id string) (*Rule, error) {
	if !b.away(ctx, "rules", id) {
		return b.Service.Rule(ctx, id)
	}
	list, err := one[[]Placed](ctx, b, "PlacedRules")
	if err != nil {
		return nil, err
	}
	for _, p := range list {
		if p.Rule.ID == id {
			return &p.Rule, nil
		}
	}
	return nil, ErrNotFound
}

// CheckRule checks a rule without storing it.
func (b *Both) CheckRule(ctx context.Context, r Rule) (Rule, error) {
	if b.boxAway(ctx, r.MailboxID) {
		return one[Rule](ctx, b, "CheckRule", r)
	}
	return b.Service.CheckRule(ctx, r)
}

// TryRule says which mail a rule would hit now.
func (b *Both) TryRule(ctx context.Context, r Rule) (*Trial, error) {
	local, there := b.sides(ctx, r.MailboxID, "")
	l, t, err := two(local, there, func() (*Trial, error) { return b.Service.TryRule(ctx, r) }, func() (*Trial, error) { return one[*Trial](ctx, b, "TryRule", r) })
	if err != nil || t == nil {
		return l, err
	}
	if l == nil {
		return t, nil
	}
	for i := range t.Messages {
		t.Messages[i].place()
	}
	l.Checked, l.Hits, l.Unknown = l.Checked+t.Checked, l.Hits+t.Hits, l.Unknown+t.Unknown
	l.Messages = joined(&Page{Messages: l.Messages}, &Page{Messages: t.Messages}, ruleExample).Messages
	return l, nil
}

// SaveRule adds a rule, or changes the one with this id. It is stored where its mailbox is, and one for
// all mailboxes in both places.
func (b *Both) SaveRule(ctx context.Context, r Rule) (*Rule, error) {
	if len(b.boxesThere(anywhere(ctx))) == 0 {
		return b.Service.SaveRule(ctx, r)
	}
	r, err := b.CheckRule(ctx, r)
	if err != nil {
		return nil, err
	}
	list, err := b.placed(anywhere(ctx))
	if err != nil {
		return nil, err
	}
	p := Placed{Rule: r, Position: 1}
	for _, o := range list {
		p.Position = max(p.Position, o.Position+1)
	}
	if r.ID == "" {
		if len(list) >= maxRules {
			return nil, invalid("Atrium holds at most %d rules", maxRules)
		}
		p.Rule.ID = newID("r")
	} else if i := slices.IndexFunc(list, func(o Placed) bool { return o.Rule.ID == r.ID }); i >= 0 {
		p.Position = list[i].Position
	} else if _, err = b.Rule(ctx, r.ID); err != nil { // the other side may not have answered
		return nil, err
	}
	there := b.boxAway(ctx, r.MailboxID)
	if there || r.MailboxID == "" {
		if err = none(ctx, b, "KeepRule", p); err != nil {
			return nil, err
		}
	} else if r.ID != "" {
		if err = none(anywhere(ctx), b, "RemoveRule", r.ID); err != nil && !errors.Is(err, ErrNotFound) {
			return nil, err
		}
	}
	if !there {
		err = b.KeepRule(ctx, p)
	} else if err = b.Service.RemoveRule(ctx, p.Rule.ID); errors.Is(err, ErrNotFound) {
		err = nil
	}
	return &p.Rule, err
}

// RemoveRule removes a rule.
func (b *Both) RemoveRule(ctx context.Context, id string) error {
	return b.removeBoth(ctx, "RemoveRule", id, b.Service.RemoveRule)
}

func (b *Both) removeBoth(ctx context.Context, method, id string, here func(context.Context, string) error) error {
	if len(b.boxesThere(anywhere(ctx))) == 0 {
		return here(ctx, id)
	}
	away := none(ctx, b, method, id)
	if away != nil && !errors.Is(away, ErrNotFound) {
		return away
	}
	err := here(ctx, id)
	if errors.Is(err, ErrNotFound) && away == nil {
		return nil
	}
	return err
}

// OrderRules puts the rules in this order.
func (b *Both) OrderRules(ctx context.Context, ids []string) error {
	if len(b.boxesThere(ctx)) == 0 {
		return b.Service.OrderRules(ctx, ids)
	}
	list, err := b.placed(ctx)
	if err != nil {
		return err
	}
	for _, p := range list {
		if !slices.Contains(ids, p.Rule.ID) {
			ids = append(ids, p.Rule.ID)
		}
	}
	if err = none(ctx, b, "OrderRules", ids); err != nil {
		return err
	}
	return b.Service.OrderRules(ctx, ids)
}

// RuleLog lists what rules did, the newest first.
func (b *Both) RuleLog(ctx context.Context) ([]RuleLog, error) {
	l, t, err := two(true, len(b.boxesThere(ctx)) > 0, func() ([]RuleLog, error) { return b.Service.RuleLog(ctx) }, func() ([]RuleLog, error) {
		ctx, cancel := quick(ctx)
		defer cancel()
		return one[[]RuleLog](ctx, b, "RuleLog")
	})
	for i := range t {
		t[i].N += thereLog
	}
	if len(t) == 0 {
		return l, err
	}
	l = append(l, t...)
	slices.SortStableFunc(l, func(x, y RuleLog) int { return cmp.Or(cmp.Compare(y.At, x.At), cmp.Compare(y.N, x.N)) })
	return l[:min(len(l), maxRuleLog)], err
}

// UndoRules takes back what rules did.
func (b *Both) UndoRules(ctx context.Context, ns []int64, ruleID string) (int, error) {
	var here, away []int64
	for _, n := range ns {
		if n > thereLog {
			away = append(away, n-thereLog)
		} else {
			here = append(here, n)
		}
	}
	there := len(b.boxesThere(ctx)) > 0
	if ruleID == "" {
		there = there && len(away) > 0
	}
	if !there {
		return b.Service.UndoRules(ctx, here, ruleID)
	}
	n, awayErr := one[int](ctx, b, "UndoRules", away, ruleID)
	if ruleID == "" && len(here) == 0 {
		return n, awayErr
	}
	m, err := b.Service.UndoRules(ctx, here, ruleID)
	if n+m > 0 {
		return n + m, nil
	}
	return 0, cmp.Or(err, awayErr)
}

// --- templates ----------------------------------------------------------------------------------------------------

// Templates lists them. They are in both places, for the browser and for the other computers.
func (b *Both) Templates(ctx context.Context) ([]Template, error) {
	list, err := merged(ctx, b, "Templates", func() ([]Template, error) { return b.Service.Templates(ctx) }, func(x, y Template) int {
		return cmp.Or(strings.Compare(strings.ToLower(x.Name), strings.ToLower(y.Name)), strings.Compare(x.ID, y.ID))
	})
	seen := map[string]bool{}
	return slices.DeleteFunc(list, func(t Template) bool {
		had := seen[t.ID]
		seen[t.ID] = true
		return had
	}), err
}

// SaveTemplate adds a template, or changes the one with this id.
func (b *Both) SaveTemplate(ctx context.Context, t Template) (*Template, error) {
	if len(b.boxesThere(anywhere(ctx))) == 0 {
		return b.Service.SaveTemplate(ctx, t)
	}
	t, err := checkTemplate(t)
	if err != nil {
		return nil, err
	}
	list, err := b.Templates(ctx)
	if err != nil {
		return nil, err
	}
	switch {
	case t.ID == "" && len(list) >= maxTemplates:
		return nil, invalid("Atrium holds at most %d templates", maxTemplates)
	case t.ID == "":
		t.ID = newID("t")
	case !slices.ContainsFunc(list, func(o Template) bool { return o.ID == t.ID }):
		return nil, ErrNotFound
	}
	if err = none(ctx, b, "KeepTemplate", t); err != nil {
		return nil, err
	}
	return &t, b.KeepTemplate(ctx, t)
}

// RemoveTemplate removes one.
func (b *Both) RemoveTemplate(ctx context.Context, id string) error {
	return b.removeBoth(ctx, "RemoveTemplate", id, b.Service.RemoveTemplate)
}

// FillTemplate fills in the fields of a template, where the mailbox is that it is for.
func (b *Both) FillTemplate(ctx context.Context, id string, in Fill) (*Filled, error) {
	list, err := b.Templates(ctx)
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(list, func(t Template) bool { return t.ID == id })
	if i < 0 {
		return nil, ErrNotFound
	}
	if b.boxAway(ctx, in.MailboxID) {
		if err = none(ctx, b, "KeepTemplate", list[i]); err != nil { // it can be of before the move
			return nil, err
		}
		return one[*Filled](ctx, b, "FillTemplate", id, in)
	}
	if !b.has(ctx, "templates", id) {
		if err = b.KeepTemplate(ctx, list[i]); err != nil {
			return nil, err
		}
	}
	return b.Service.FillTemplate(ctx, id, in)
}
