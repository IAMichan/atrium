// Package push sends notifications of new messages to the browsers and phones where the person
// asked for them. A message is encrypted here and only opened in that browser: the push service of
// Google, Apple, Mozilla or Microsoft in between sees that something came, not what. See docs/web.md.
package push

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/media"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/networks"
	"github.com/IAMichan/atrium/core/internal/store"
	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

const (
	maxDevices = 20
	keyState   = "push_key"
	// fresh is how old a message may be: what came in while this Atrium was off is no news.
	fresh = 5 * time.Minute
	// keep is how long a push service holds a message for a phone that is off.
	keep = 12 * time.Hour
	// knownFor is how long an answer about the signed-in browsers counts.
	knownFor = 5 * time.Minute
	atOnce   = 4
	// ringEvery is how long after one notification of a call that rings the next one comes. A browser
	// makes one short sound for each, and push services slow down who sends many.
	ringEvery = 8 * time.Second
	// ringFor is how long a push service holds one for a phone that is off: a late one is no use.
	ringFor = time.Minute
)

// Mail arrives in batches. Check for changes to it in batches too.
const settle = 3 * time.Second

// Device is a browser that gets notifications.
type Device struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
	// Session is the sign-in of the browser. When it ends, so do the notifications.
	Session string `json:"session"`
	// Preview puts the text in the notification. Without it, it only says who wrote.
	Preview bool `json:"preview"`
	// Mail also tells of new mail in the mailboxes that give notifications.
	Mail bool `json:"mail,omitempty"`
	// Lang is the language of Atrium in that browser, such as "nl". Empty is English.
	Lang string `json:"lang,omitempty"`
	// Reads says that the page of this browser knows what a note with Read is.
	Reads bool `json:"reads,omitempty"`
	// Events also tells of what begins soon in the calendars, Before minutes ahead; below zero is never.
	Events bool `json:"events,omitempty"`
	Before int  `json:"before,omitempty"`
	// Zone is the time zone of the browser, such as Europe/Amsterdam. An Atrium in the cloud has another one.
	Zone string `json:"zone,omitempty"`
}

// ErrDevice says that a browser gave something that is no address for notifications.
var ErrDevice = errors.New("This browser gave no usable address for notifications")

// services are the only places that a message may go to. The address comes from a browser, and this
// program can reach more than that browser can.
var services = []string{
	"fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com",
	".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com",
}

// appleApp is the address of the app for iPhone and iPad (ios/): "apple:" with the name that the sync
// server gave it. That server is the only place it goes to.
const appleApp = "apple:"

var appleID = regexp.MustCompile(`^[\w-]{16,64}$`)

// app gives that name, for a device that is the app and no browser.
func (d Device) app() (string, bool) { return strings.CutPrefix(d.Endpoint, appleApp) }

// most is how long a message for this device can be before it is sealed.
func (d Device) most() int {
	if _, ok := d.app(); ok {
		return proto.MaxAppleMessage - sealing
	}
	return maxPlain
}

func (d Device) check() (*url.URL, error) {
	u, err := url.Parse(d.Endpoint)
	if err != nil {
		return nil, ErrDevice
	}
	if id, ok := d.app(); ok {
		if !appleID.MatchString(id) {
			return nil, ErrDevice
		}
	} else if u.Scheme != "https" || u.User != nil || u.Port() != "" || len(d.Endpoint) > 2000 {
		return nil, ErrDevice
	} else if host := strings.ToLower(u.Hostname()); !slices.ContainsFunc(services, func(s string) bool {
		return host == s || strings.HasPrefix(s, ".") && strings.HasSuffix(host, s)
	}) {
		return nil, ErrDevice
	}
	key, err1 := unb64(d.Keys.P256dh)
	auth, err2 := unb64(d.Keys.Auth)
	if err1 != nil || err2 != nil || len(key) != 65 || len(auth) != 16 || d.Session == "" || len(d.Session) > 200 || len(d.Lang) > 20 ||
		d.Before < -1 || d.Before > maxBefore || len(d.Zone) > 100 {
		return nil, ErrDevice
	}
	return u, nil
}

// note is what the service worker gets (app/src/renderer/web-public/sw.js).
type note struct {
	Title string `json:"title,omitempty"`
	Body  string `json:"body,omitempty"`
	Chat  string `json:"chat,omitempty"`
	// Message is the message of that chat that it is about, so that each has its own notification. Empty
	// is about the chat itself: that somebody calls, and then that the call was missed.
	Message string `json:"message,omitempty"`
	// Mail is what to open instead of a chat: "mail:" with a message, or "mailbox:" with a mailbox.
	Mail string `json:"mail,omitempty"`
	// IDs are the unread messages that Mail is about when it is a mailbox. Without them the page cannot
	// tell which those were.
	IDs []string `json:"ids,omitempty"`
	// Event is the event to open instead of a chat: "event:" with its id.
	Event string `json:"event,omitempty"`
	// Join is the link of its meeting, and JoinWord what the button for that says.
	Join     string `json:"join,omitempty"`
	JoinWord string `json:"join_word,omitempty"`
	// Network is where the chat is, for its logo.
	Network string `json:"network,omitempty"`
	// Icon is the photo of who wrote, or of the group, as a data address.
	Icon string `json:"icon,omitempty"`
	// Photo says where the photo that somebody sent is, with its key (picture.go).
	Photo string `json:"photo,omitempty"`
	// Read takes the notifications of the chat or mail away; there is nothing to show then.
	Read bool `json:"read,omitempty"`
	// Batch stays the same for all messages of a chat until it is read. One of mail has its own, for a
	// browser that hears of it with Cleared.
	Batch int64 `json:"batch,omitempty"`
	// Cleared tells browsers that cannot take a read on its own which batches can go.
	Cleared []int64 `json:"cleared,omitempty"`
	// Loose is about something that does not count as unread, such as a call that rings.
	Loose bool `json:"loose,omitempty"`
	// Ring is about a call that rings now, so it stays on the screen. With Read the ringing is over. Only
	// for browsers that can be told so.
	Ring bool `json:"ring,omitempty"`

	// until is when it is no news any more; zero is after keep.
	until time.Time
}

// topic is what a newer notification takes the place of. sw.js makes its tag the same way.
func (n note) topic() string {
	if n.Ring && n.Read {
		return n.Chat + "#ring" // it may not take the place of that the call was missed
	}
	if n.Message != "" {
		return n.Chat + "#" + n.Message
	}
	return cmp.Or(n.Chat, n.Mail, n.Event)
}

// plain is what goes to the browser. Text that takes too much room loses its end: a notification
// that is too long would not come at all.
func (n note) plain(most int) ([]byte, error) {
	for {
		var out bytes.Buffer
		enc := json.NewEncoder(&out)
		enc.SetEscapeHTML(false) // six bytes for each < and &
		if err := enc.Encode(n); err != nil {
			return nil, err
		}
		size := utf8.RuneCountInString(n.Body)
		switch {
		case out.Len() <= most || n.Icon == "" && len(n.Cleared) == 0 && n.IDs == nil && size < 20:
			return out.Bytes(), nil
		case n.Icon != "":
			n.Icon = ""
		case len(n.Cleared) > 0:
			n.Cleared = n.Cleared[(len(n.Cleared)+1)/2:]
		case n.IDs != nil:
			n.IDs = nil
		default:
			n.Body = clip(n.Body, size/2)
		}
	}
}

// Service sends the notifications.
type Service struct {
	Log   zerolog.Logger
	Store *store.Store
	// On says whether browsers may use this Atrium at all.
	On func() bool
	// Sessions lists the sign-ins of the account, so a browser that was signed out hears nothing.
	Sessions func(ctx context.Context) ([]string, error)
	// MailOn says whether browsers may use the mailboxes too; nil is yes.
	MailOn func() bool
	// Hides says whether a browser gets nothing of an account, mailbox or calendar account; nil is never.
	Hides func(ctx context.Context, session, id string) bool
	// Unread gives which of these mails are still there and unread; nil without mail here.
	Unread func(ctx context.Context, ids []string) ([]string, error)
	// Events gives what begins between two moments; nil without calendars here.
	Events func(ctx context.Context, from, to time.Time) ([]Event, error)
	// Photo reads a stored picture; nil is no photos.
	Photo func(id string) ([]byte, error)
	// Leave puts a sealed photo where a browser can get it and gives its name there; nil is no photos
	// of messages.
	Leave func(ctx context.Context, sealed []byte) (string, error)
	// Apple brings a sealed message to the app on an iPhone or iPad, by way of the sync server, and gives
	// the status of its answer; nil is no such app.
	Apple func(ctx context.Context, id string, m proto.AppleMessage) (int, error)
	// HTTP is a variable for the tests.
	HTTP *http.Client

	ctx   context.Context
	slots chan struct{}

	mu      sync.Mutex
	waiting map[string]*chatQueue // chats with a sender running, oldest message first
	letters map[string]*letters   // by mailbox
	told    map[string]int64      // last batch of each chat that can still be on screen
	order   int64
	cleared []int64     // recently read batches, oldest first
	mails   []*toldMail // the same for mail, oldest first
	shown   []shown     // what pages showed themselves, oldest first
	looking bool        // it will look soon which of those were read
	key     *signer
	known   []string
	knownAt time.Time
}

type chatQueue struct {
	read int64
	list []*waiting
}

type waiting struct {
	msg    *model.Message
	unread bool            // it counted as unread when it came in
	call   *calls.Call     // what rings, when msg is about that
	rung   map[string]bool // the browsers that were told that it rings, by endpoint
	over   bool            // it rings no more
}

// id is what a page calls it that showed it itself.
func (w *waiting) id() string {
	if w.call != nil {
		return w.call.Info().ID
	}
	return w.msg.ID
}

// Start makes the service ready; it stops with ctx.
func (s *Service) Start(ctx context.Context) {
	s.ctx, s.slots, s.waiting = ctx, make(chan struct{}, atOnce), map[string]*chatQueue{}
	s.letters, s.told = map[string]*letters{}, map[string]int64{}
	s.order = time.Now().UnixMicro()
	if s.HTTP == nil {
		s.HTTP = &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
}

func (s *Service) signer(ctx context.Context) (*signer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.key != nil {
		return s.key, nil
	}
	raw, err := s.Store.CoreState(ctx, keyState)
	if err != nil {
		return nil, err
	}
	if raw == "" {
		if raw, err = newKey(); err != nil {
			return nil, err
		}
		if err = s.Store.SetCoreState(ctx, keyState, raw); err != nil {
			return nil, err
		}
	}
	s.key, err = readKey(raw)
	return s.key, err
}

// Key is what a browser needs to make an address that only this Atrium can use.
func (s *Service) Key(ctx context.Context) (string, error) {
	k, err := s.signer(ctx)
	if err != nil {
		return "", err
	}
	return b64.EncodeToString(k.public), nil
}

// Add turns notifications on for a browser, or changes how it gets them.
func (s *Service) Add(ctx context.Context, d Device) error {
	if _, err := d.check(); err != nil {
		return err
	}
	list, err := s.devices(ctx)
	if err != nil {
		return err
	}
	for _, old := range list {
		if old.Session == d.Session && old.Endpoint != d.Endpoint {
			if err = s.Remove(ctx, old.Endpoint); err != nil { // the browser made a new address
				return err
			}
		}
	}
	if len(list) >= maxDevices && !slices.ContainsFunc(list, func(o Device) bool { return o.Endpoint == d.Endpoint || o.Session == d.Session }) {
		return fmt.Errorf("Notifications can go to at most %d browsers. Turn them off in one you do not use", maxDevices)
	}
	raw, err := json.Marshal(d)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.knownAt = time.Time{} // it may have signed in just now
	s.mu.Unlock()
	return s.Store.PutPushDevice(ctx, d.Endpoint, string(raw))
}

// Remove turns them off for a browser.
func (s *Service) Remove(ctx context.Context, endpoint string) error {
	return s.Store.DeletePushDevice(ctx, endpoint)
}

// Forget turns them off for all browsers, for when those may no longer use this Atrium. With mailOnly
// they still hear of messages.
func (s *Service) Forget(ctx context.Context, mailOnly bool) error {
	list, err := s.devices(ctx)
	if err != nil {
		return err
	}
	for _, d := range list {
		if !mailOnly {
			err = s.Remove(ctx, d.Endpoint)
		} else if d.Mail {
			d.Mail = false
			err = s.Add(ctx, d)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// hides remembers the answers for one round of notifications.
func (s *Service) hides(ctx context.Context) func(d Device, id string) bool {
	known := map[[2]string]bool{}
	return func(d Device, id string) bool {
		if s.Hides == nil {
			return false
		}
		key := [2]string{d.Session, id}
		out, ok := known[key]
		if !ok {
			out = s.Hides(ctx, d.Session, id)
			known[key] = out
		}
		return out
	}
}

// Has says whether a browser gets notifications.
func (s *Service) Has(ctx context.Context, endpoint string) (*Device, error) {
	list, err := s.devices(ctx)
	if err != nil {
		return nil, err
	}
	for _, d := range list {
		if d.Endpoint == endpoint {
			return &d, nil
		}
	}
	return nil, nil
}

func (s *Service) devices(ctx context.Context) ([]Device, error) {
	raws, err := s.Store.PushDevices(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]Device, 0, len(raws))
	for _, raw := range raws {
		var d Device
		if json.Unmarshal([]byte(raw), &d) == nil {
			out = append(out, d)
		}
	}
	return out, nil
}

// Test sends one notification to one browser, so a person sees that it works.
func (s *Service) Test(ctx context.Context, endpoint string) error {
	d, err := s.Has(ctx, endpoint)
	if err != nil {
		return err
	}
	if d == nil {
		return store.ErrNotFound
	}
	return s.send(ctx, *d, note{Title: "Atrium", Body: wordsIn(d.Lang).works})
}

// Incoming hears of every new message of somebody else (store.OnIncoming).
func (s *Service) Incoming(m *model.Message, c *model.Chat) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if c.UnreadCount <= 1 { // everything before this one was read
		s.dropUnread(c.ID)
	}
	if !Wanted(m, c, time.Now()) {
		return
	}
	q := s.queue(c.ID)
	q.list = append(q.list, &waiting{msg: m, unread: c.UnreadCount > 0})
}

// queue starts delivery immediately, off the store's thread. With mu held.
func (s *Service) queue(id string) *chatQueue {
	q := s.waiting[id]
	if q == nil {
		q = &chatQueue{}
		s.waiting[id] = q
		go s.deliver(id, q)
	}
	return q
}

// deliver keeps sends in order for one chat, including a read while a message is in flight.
func (s *Service) deliver(id string, q *chatQueue) {
	for {
		on := s.ctx.Err() == nil && s.On()
		s.mu.Lock()
		batch := *q
		*q = chatQueue{}
		s.mu.Unlock()

		if on && batch.read != 0 {
			s.tellRead(id, batch.read)
		}
		if on && len(batch.list) > 0 {
			s.tell(id, batch.list)
		}

		s.mu.Lock()
		if q.read == 0 && len(q.list) == 0 {
			delete(s.waiting, id)
			s.mu.Unlock()
			return
		}
		s.mu.Unlock()
	}
}

// Ringing tells of a call that comes in, so somebody without an open Atrium can still take it.
func (s *Service) Ringing(c *calls.Call) {
	info := c.Info()
	chat, err := s.Store.GetChat(s.ctx, info.ChatID)
	if err != nil {
		return
	}
	m := &model.Message{ChatID: chat.ID, Kind: model.KindCall, Timestamp: info.CreatedAt, Call: &model.CallRecord{Video: info.Video}}
	if !Wanted(m, chat, time.Now()) {
		return
	}
	w := &waiting{msg: m, call: c, rung: map[string]bool{}}
	s.ring(chat.ID, w)
	go s.keepRinging(chat.ID, w)
}

func (s *Service) ring(chatID string, w *waiting) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if q := s.queue(chatID); !slices.Contains(q.list, w) {
		q.list = append(q.list, w)
	}
}

// keepRinging tells of a call again and again until somebody answers or the caller gives up, as a phone
// does: a single notification is easy to miss. Then it takes the notification away.
func (s *Service) keepRinging(chatID string, w *waiting) {
	for last := time.Now(); ; {
		select {
		case <-s.ctx.Done():
			return
		case <-time.After(time.Second):
		}
		if w.call.Info().State != calls.Ringing {
			s.ring(chatID, &waiting{msg: w.msg, call: w.call, rung: w.rung, over: true})
			return
		}
		if time.Since(last) >= ringEvery {
			last = time.Now()
			s.ring(chatID, w)
		}
	}
}

// stopRinging takes the notification of a call away in the browsers that got it.
func (s *Service) stopRinging(ctx context.Context, chatID string, devices []Device, w *waiting) {
	s.toAll(ctx, devices, func(d Device) []note {
		if !w.rung[d.Endpoint] || !d.takesReads() {
			return nil
		}
		// A worker of before Ring looks for this batch, and finds nothing.
		return []note{{Chat: chatID, Read: true, Ring: true, Batch: -1}}
	}).Wait()
}

// Wanted says whether a message is one to notify about. The app decides the same way for its own
// notifications (shouldNotify in app/src/renderer/src/lib/chats.ts). Labels are looked at later.
func Wanted(m *model.Message, c *model.Chat, now time.Time) bool {
	switch {
	case m.Sender.IsMe, m.Deleted, m.Kind == "system", m.Kind == "notice", m.Call != nil && !m.Call.News():
		return false
	case c.Kind == model.KindStatus, c.Request, c.Blocked:
		return false
	case now.Sub(time.UnixMilli(m.Timestamp)) > fresh:
		return false
	case m.Alert != nil:
		return m.Alert.Notify == model.NotifyAlways
	case c.Kind == model.KindChannel, c.LowPriority, c.Archived, store.IsMuted(c):
		return false
	}
	return !c.MentionsOnly || c.Mentions > 0
}

// tell sends what came in a chat, with a notification for each message.
func (s *Service) tell(chatID string, list []*waiting) {
	ctx, cancel := context.WithTimeout(s.ctx, time.Minute)
	defer cancel()
	devices, err := s.devices(ctx)
	if err != nil {
		return
	}
	if account, err := s.Store.ChatAccountID(ctx, chatID); err == nil {
		hides := s.hides(ctx)
		devices = slices.DeleteFunc(devices, func(d Device) bool { return hides(d, account) })
	}
	list = slices.DeleteFunc(list, func(w *waiting) bool {
		if w.over {
			s.stopRinging(ctx, chatID, devices, w)
			return true
		}
		if w.call != nil && w.call.Info().State != calls.Ringing {
			return true // answered or given up in the meantime
		}
		return len(s.notShown(slices.Clone(devices), w.id())) == 0
	})
	if len(list) == 0 {
		return
	}
	var order int64
	var first bool
	if slices.ContainsFunc(list, func(w *waiting) bool { return w.unread }) {
		s.mu.Lock()
		order = s.told[chatID]
		if order == 0 {
			first = true
			s.order++
			order = s.order
			s.told[chatID] = order // before looking: it can be read from here on
		}
		s.mu.Unlock()
	}
	chat, err := s.Store.GetChat(ctx, chatID)
	if first && (err != nil || chat.UnreadCount == 0) { // keep any earlier batch until Read clears it
		s.mu.Lock()
		delete(s.told, chatID)
		s.mu.Unlock()
	}
	if err != nil {
		return
	}
	quiet, via := s.labelQuiet(ctx, chat), s.via(ctx, chat)
	// Photos in a burst share one deadline so a slow upload cannot hold up every message in turn.
	pictures, stop := context.WithTimeout(ctx, leaveFor)
	defer stop()
	var all []func(Device) *note
	for _, w := range list {
		if w.unread && chat.UnreadCount == 0 || w.msg.Alert == nil && quiet {
			continue
		}
		if show := s.show(ctx, pictures, chat, via, w); show != nil {
			all = append(all, show)
		}
	}
	s.toAll(ctx, devices, func(d Device) (notes []note) {
		for _, show := range all {
			if n := show(d); n != nil {
				if d.Reads && !n.Loose {
					n.Batch = order
				}
				notes = append(notes, *n)
			}
		}
		return notes
	}).Wait()
}

// show makes the notification of one message or call for each browser: nil for one that showed it itself.
func (s *Service) show(ctx, pictures context.Context, chat *model.Chat, via string, w *waiting) func(Device) *note {
	news := news{chat: chat, via: via, msg: w.msg}
	if w.call == nil {
		m, err := s.Store.GetMessage(ctx, w.msg.ID) // it can be edited by now
		if err != nil || m.Deleted {
			return nil // taken back in the meantime
		}
		m.Alert = w.msg.Alert
		news.msg = m
	}
	var photo []byte
	if !chat.Locked {
		photo = s.photo(chat, w.msg)
	}
	sent := sync.OnceValue(func() string { return s.leave(pictures, news.msg) }) // one for all browsers
	return func(d Device) *note {
		if len(s.notShown([]Device{d}, w.id())) == 0 {
			return nil
		}
		n := news.note(d.Preview, wordsIn(d.Lang))
		n.Loose = !w.unread
		if w.call != nil {
			n.Ring, n.until = d.takesReads(), time.Now().Add(ringFor)
			w.rung[d.Endpoint] = true
		}
		if d.Preview && d.showsPictures() && !chat.Locked {
			n.Photo = sent()
		}
		if plain, err := n.plain(d.most()); err == nil && photo != nil {
			n.Icon = media.Face(photo, d.most()-len(plain)-len(`,"icon":""`))
		}
		return &n
	}
}

// via names the network of a chat, and the account too when there are more on that network, as viaName
// in the app does.
func (s *Service) via(ctx context.Context, c *model.Chat) string {
	info, ok := networks.Get(c.Network)
	if !ok {
		return ""
	}
	list, err := s.Store.ListAccounts(ctx)
	if err != nil {
		return info.Name
	}
	list = slices.DeleteFunc(list, func(a *model.Account) bool { return a.Network != c.Network })
	if i := slices.IndexFunc(list, func(a *model.Account) bool { return a.ID == c.AccountID }); i >= 0 && len(list) > 1 {
		if name := cmp.Or(list[i].CustomName, list[i].Handle, list[i].DisplayName); name != "" {
			return info.Name + " · " + clip(name, 30)
		}
	}
	return info.Name
}

// photo is the picture of the chat, or else of who wrote.
func (s *Service) photo(c *model.Chat, m *model.Message) []byte {
	if s.Photo == nil {
		return nil
	}
	for _, url := range []string{c.AvatarURL, m.Sender.AvatarURL} {
		if id, ok := strings.CutPrefix(url, "/v1/media/"); ok && id != "" {
			if data, err := s.Photo(id); err == nil {
				return data
			}
		}
	}
	return nil
}

// toAll sends to every browser that is still signed in what it is to show, one after another.
// Chats wait for these sends before starting the next batch so messages cannot overtake each other.
func (s *Service) toAll(ctx context.Context, list []Device, show func(Device) []note) *sync.WaitGroup {
	var sends sync.WaitGroup
	sessions, err := s.sessions(ctx)
	if err != nil {
		s.Log.Debug().Err(err).Msg("Notifications: could not see which browsers are signed in")
		return &sends
	}
	for _, d := range list {
		if !slices.Contains(sessions, d.Session) {
			_ = s.Remove(ctx, d.Endpoint)
			continue
		}
		notes := show(d)
		if len(notes) == 0 {
			continue
		}
		s.slots <- struct{}{}
		sends.Go(func() {
			defer func() { <-s.slots }()
			for _, n := range notes {
				ctx, cancel := context.WithTimeout(s.ctx, time.Minute)
				err := s.send(ctx, d, n)
				cancel()
				if err != nil {
					s.Log.Debug().Err(err).Msg("A notification was not sent")
				}
			}
		})
	}
	return &sends
}

func (s *Service) labelQuiet(ctx context.Context, c *model.Chat) bool {
	for _, id := range c.Labels {
		if l, err := s.Store.GetLabel(ctx, id); err == nil && LabelQuiet(l, time.Now()) {
			return true
		}
	}
	return false
}

// LabelQuiet says whether a label is outside its hours, as isLabelQuiet in the app does.
func LabelQuiet(l *model.Label, now time.Time) bool {
	if l.SnoozedUntil > now.UnixMilli() {
		return true
	}
	if l.Hours == nil {
		return false
	}
	at := now.Format("15:04")
	day, from, to := int(now.Weekday()), l.Hours.From, l.Hours.To
	if from < to {
		return !(slices.Contains(l.Hours.Days, day) && at >= from && at < to)
	}
	// Past midnight: the part after 00:00 belongs to the day before.
	evening := slices.Contains(l.Hours.Days, day) && at >= from
	night := slices.Contains(l.Hours.Days, (day+6)%7) && at < to
	return !evening && !night
}

// sessions asks for the sign-ins of the account now and then. When that does not work, nothing is
// sent: a browser that was signed out must not hear anything.
func (s *Service) sessions(ctx context.Context) ([]string, error) {
	s.mu.Lock()
	known, at := s.known, s.knownAt
	s.mu.Unlock()
	if time.Since(at) < knownFor {
		return known, nil
	}
	list, err := s.Sessions(ctx)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	s.known, s.knownAt = list, time.Now()
	s.mu.Unlock()
	return list, nil
}

func clip(s string, most int) string {
	if utf8.RuneCountInString(s) <= most {
		return s
	}
	return string([]rune(s)[:most]) + "…"
}

func (s *Service) send(ctx context.Context, d Device, n note) error {
	to, err := d.check()
	if err != nil {
		return err
	}
	key, err := s.signer(ctx)
	if err != nil {
		return err
	}
	if !n.Read && d.Reads {
		_, app := d.app()
		withReads := app || !d.takesReads() // Apple may hold back what shows nothing
		s.mu.Lock()
		read := n.Batch != 0 && n.Chat != "" && s.told[n.Chat] != n.Batch
		if withReads {
			n.Cleared = slices.Clone(s.cleared)
		}
		s.mu.Unlock()
		if read {
			return nil // read while preparing the notification
		}
	}
	plain, err := n.plain(d.most())
	if err != nil {
		return err
	}
	browser, _ := unb64(d.Keys.P256dh)
	auth, _ := unb64(d.Keys.Auth)
	body, err := seal(plain, browser, auth)
	if err != nil {
		return err
	}
	// A newer one with the same topic takes the place of one that a phone did not get yet. The
	// name says nothing about the chat to whoever runs the push service.
	name := sha256.Sum256([]byte(d.Keys.Auth + n.topic()))
	ttl := keep
	if !n.until.IsZero() {
		ttl = max(0, min(keep, time.Until(n.until)))
	}
	for try := 0; ; try++ {
		status, again, err := s.pass(ctx, d, to, key, body, b64.EncodeToString(name[:24]), ttl, n.Read)
		switch {
		case err == nil && status >= 200 && status < 300:
			return nil
		case status == http.StatusNotFound || status == http.StatusGone:
			_ = s.Remove(ctx, d.Endpoint) // the person took the permission back
			return errors.New("This browser no longer takes notifications")
		case try > 0 || err == nil && status < 500 && status != http.StatusTooManyRequests:
			if err != nil {
				return errors.New("The notification service could not be reached")
			}
			return fmt.Errorf("The notification service refused it (%d)", status)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(again):
		}
	}
}

// pass gives a sealed message to who brings it to the device.
func (s *Service) pass(ctx context.Context, d Device, to *url.URL, key *signer, body []byte, topic string, ttl time.Duration, quiet bool) (status int, again time.Duration, err error) {
	id, ok := d.app()
	if !ok {
		return s.post(ctx, to, key, body, topic, ttl)
	}
	if s.Apple == nil {
		return 0, 0, errors.New("no way to the app")
	}
	status, err = s.Apple(ctx, id, proto.AppleMessage{Data: body, Topic: topic, TTL: int(ttl.Seconds()), Quiet: quiet})
	return status, 5 * time.Second, err
}

func (s *Service) post(ctx context.Context, to *url.URL, key *signer, body []byte, topic string, ttl time.Duration) (status int, again time.Duration, err error) {
	again = 5 * time.Second
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, to.String(), bytes.NewReader(body))
	if err != nil {
		return 0, again, err
	}
	auth, err := key.header(to, time.Now())
	if err != nil {
		return 0, again, err
	}
	req.Header.Set("Authorization", auth)
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", fmt.Sprint(int(ttl.Seconds())))
	req.Header.Set("Urgency", "high")
	req.Header.Set("Topic", topic)
	res, err := s.HTTP.Do(req) // #nosec G704 -- check() only lets known push services through
	if err != nil {
		return 0, again, err
	}
	defer func() { _ = res.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
	if d, perr := time.ParseDuration(res.Header.Get("Retry-After") + "s"); perr == nil && d > 0 {
		again = min(d, 30*time.Second)
	}
	return res.StatusCode, again, nil
}
