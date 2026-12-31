package bridges

import (
	"context"
	"fmt"
	"math"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// Networks limit and ban accounts that behave like spam: many messages in a short time, or many
// people who do not know the account. A person seldom does that by hand, but an AI agent, a list of
// scheduled messages or forwarding to many chats does it in a second. So every account has a pace.
// Ordinary chatting stays under it. What goes over it is not lost: messages wait for their turn, and
// for looking up or adding people Atrium says when it can go on.
//
// The numbers are our own guess, on the safe side: no network tells what it allows. This makes a ban
// less likely and cannot rule it out. When a network does say that it is too much, the account goes
// slower for a while, see strain.go. What counts over a long time stays when Atrium starts again.

// Pace is how fast an account may send. The zero value is no limit.
type Pace struct {
	// AtOnce is how many messages may go without waiting, Every how long it takes to get one back.
	AtOnce int
	Every  time.Duration
	// Strangers is set for a network where anybody can be written to, and where writing to many new
	// people looks like spam. In a workspace everybody is a colleague.
	Strangers bool
}

var (
	chatPace   = Pace{AtOnce: 20, Every: 3 * time.Second, Strangers: true}
	strictPace = Pace{AtOnce: 15, Every: 5 * time.Second, Strangers: true} // these lock accounts that look automated
	workPace   = Pace{AtOnce: 20, Every: time.Second}
)

// Reactions, deleting, read receipts, muting and so on weigh less than a message, but marking hundreds
// of chats as read in one second is no person either. So many of them go for each message.
const smallPerMessage = 3

func (p Pace) small() Pace {
	return Pace{AtOnce: p.AtOnce * smallPerMessage, Every: p.Every / smallPerMessage}
}

// The same text to many people is what WhatsApp names first when it blocks an account. So writing to one
// chat after the other has a pace of its own. Somebody who goes on in a chat does not wait for it.
var spreadPace = Pace{AtOnce: 8, Every: 10 * time.Second}

// inChatFor is how long a chat counts as one that the user is busy in.
const inChatFor = 10 * time.Minute

// The kinds of queue an account has.
const (
	queueSend   = "send"
	queueSmall  = "small"
	queueSpread = "spread"
)

// reach is a way to get to people that the account may not know.
type reach struct {
	key    string
	what   string // for the text to the user
	atOnce int
	every  time.Duration
}

var (
	reachFind  = reach{"find", "looking up more people", 40, 30 * time.Second}
	reachStart = reach{"start", "starting more new chats", 20, 2 * time.Minute}
	// Two minutes apart is still hundreds in a day, so a day has a limit too: 60, and then 60 a day.
	reachStartDay = reach{"day", "starting more new chats", 60, 24 * time.Minute}
	// Searching goes along with typing, so it only goes slower.
	reachSearch = reach{"search", "searching for more people", 40, 3 * time.Second}
	// Somebody who fills a large group by hand means it, so that only goes slower, see waitToAdd.
	reachAdd = reach{"add", "adding more people to groups", 20, 5 * time.Second}
)

// paces holds the pace of each account.
type paces struct {
	mu      sync.Mutex
	sending map[string]*sendQueue    // by account ID and kind, see keyOf
	reaches map[string]*rate.Limiter // by account ID and what it is for
	strains map[string]*strain       // by account ID and what it is for
	wrote   map[string]time.Time     // by chat ID: when the user last wrote there
	// save, when set, keeps what has to be there after a restart, see strain.go.
	save   func(raw string)
	saving sync.Mutex
}

func keyOf(accountID, kind string) string { return accountID + "/" + kind }

func (p *paces) queueOf(accountID, kind string, pace Pace) *sendQueue {
	p.mu.Lock()
	defer p.mu.Unlock()
	key := keyOf(accountID, kind)
	q := p.sending[key]
	if q == nil {
		q = &sendQueue{limit: rate.NewLimiter(rate.Every(pace.Every), pace.AtOnce), pace: pace, strain: p.strainOf(accountID, strainSend)}
		// Something small may have somebody waiting for it, so that never stands still.
		q.rests = kind != queueSmall
		if p.sending == nil {
			p.sending = make(map[string]*sendQueue)
		}
		p.sending[key] = q
	}
	return q
}

// newTo tells whether the user turns to a chat now, and notes that they write there.
func (p *paces) newTo(chatID string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	for c, at := range p.wrote {
		if now.Sub(at) > inChatFor {
			delete(p.wrote, c)
		}
	}
	if p.wrote == nil {
		p.wrote = make(map[string]time.Time)
	}
	_, busy := p.wrote[chatID]
	p.wrote[chatID] = now
	return !busy
}

// mayReach takes a place for reaching somebody new, or says how long to wait.
func (p *paces) mayReach(accountID string, pace Pace, limits ...reach) error {
	if !pace.Strangers {
		return nil
	}
	now := time.Now()
	wait := p.restOf(accountID, strainReach, now)
	var took []*rate.Reservation
	if wait <= 0 {
		for _, r := range limits {
			res := p.reachOf(accountID, r).ReserveN(now, 1)
			took, wait = append(took, res), max(wait, res.DelayFrom(now))
		}
	}
	if wait <= 0 {
		p.keep()
		return nil
	}
	for _, res := range took {
		res.CancelAt(now)
	}
	return fmt.Errorf("to protect your account, Atrium waits before %s. Try again in %d min.", limits[0].what, int(math.Ceil(wait.Minutes())))
}

// mayStart is mayReach for a new chat or group.
func (p *paces) mayStart(accountID string, pace Pace) error {
	return p.mayReach(accountID, pace, reachStart, reachStartDay)
}

// waitToAdd waits until somebody may be added to a group.
func (p *paces) waitToAdd(ctx context.Context, accountID string, pace Pace) error {
	if !pace.Strangers {
		return nil
	}
	return p.reachOf(accountID, reachAdd).Wait(ctx)
}

// waitToSearch waits until people may be searched for.
func (p *paces) waitToSearch(ctx context.Context, accountID string, pace Pace) error {
	if !pace.Strangers {
		return nil
	}
	return p.reachOf(accountID, reachSearch).Wait(ctx)
}

// added counts the people a new group starts with as added to it.
func (p *paces) added(accountID string, pace Pace, people int) {
	if !pace.Strangers {
		return
	}
	limit := p.reachOf(accountID, reachAdd)
	for range min(people, reachAdd.atOnce) {
		limit.Allow()
	}
}

func (p *paces) reachOf(accountID string, r reach) *rate.Limiter {
	p.mu.Lock()
	defer p.mu.Unlock()
	key := keyOf(accountID, r.key)
	l := p.reaches[key]
	if l == nil {
		l = rate.NewLimiter(rate.Every(r.every), r.atOnce)
		if p.reaches == nil {
			p.reaches = make(map[string]*rate.Limiter)
		}
		p.reaches[key] = l
	}
	return l
}

// sendQueue gives the messages of one account their turn. The newest goes first: that is most likely
// the person who writes now, while the rest is a long list for many chats. The order within a chat
// does not change, as each chat waits with one message at a time (see drain).
type sendQueue struct {
	limit *rate.Limiter
	// strain makes the pace slower after a warning of the network, and with rests also stops it for a
	// moment. Nil is never.
	pace   Pace
	strain *strain
	rests  bool

	mu      sync.Mutex
	waiting []chan struct{}
	running bool
}

// adjust sets the pace for how things are now, and says how long nothing may go.
func (q *sendQueue) adjust() time.Duration {
	if q.strain == nil {
		return 0
	}
	now := time.Now()
	slower := q.strain.slower(now)
	every, atOnce := rate.Every(q.pace.Every*time.Duration(slower)), max(1, q.pace.AtOnce/slower)
	if q.limit.Limit() != every {
		q.limit.SetLimitAt(now, every)
		q.limit.SetBurstAt(now, atOnce)
	}
	if !q.rests {
		return 0
	}
	return q.strain.rest(now)
}

// next waits until one more may go.
func (q *sendQueue) next(ctx context.Context) error {
	for {
		if rest := q.adjust(); rest > 0 {
			if !pause(ctx, rest) {
				return ctx.Err()
			}
			continue
		}
		if err := q.limit.Wait(ctx); err != nil {
			return err
		}
		if q.adjust() <= 0 { // the network may have given a warning meanwhile
			return nil
		}
	}
}

// turn waits until a message may go; false when ctx ended.
func (q *sendQueue) turn(ctx context.Context) bool {
	q.mu.Lock()
	if len(q.waiting) == 0 && q.adjust() <= 0 && q.limit.Allow() {
		q.mu.Unlock()
		return true
	}
	mine := make(chan struct{})
	q.waiting = append(q.waiting, mine)
	if !q.running {
		q.running = true
		go q.run(ctx)
	}
	q.mu.Unlock()
	select {
	case <-mine:
		return true
	case <-ctx.Done():
		return false
	}
}

// run hands out turns until nobody waits. ctx is that of the manager, so everybody stops with it.
func (q *sendQueue) run(ctx context.Context) {
	for {
		err := q.next(ctx)
		q.mu.Lock()
		last := len(q.waiting) - 1
		if err != nil {
			q.waiting, q.running = nil, false
			q.mu.Unlock()
			return
		}
		close(q.waiting[last])
		q.waiting = q.waiting[:last]
		if last == 0 {
			q.running = false
			q.mu.Unlock()
			return
		}
		q.mu.Unlock()
	}
}

// waitForPace holds what the user does until their account may do it; false when Atrium stops. That
// time does not count as waiting for the connection.
func (m *Manager) waitForPace(ctx context.Context, pace Pace, o *outItem) bool {
	if pace.AtOnce <= 0 || o.tries > 0 {
		return true
	}
	start := time.Now()
	if !isMessage(o.evt.Type) {
		if !m.waitForSmall(ctx, pace, o.chat.AccountID) {
			return false
		}
	} else {
		if pace.Strangers && m.paces.newTo(o.chat.ID) && !m.paces.queueOf(o.chat.AccountID, queueSpread, spreadPace).turn(ctx) {
			return false
		}
		if !m.paces.queueOf(o.chat.AccountID, queueSend, pace).turn(ctx) {
			return false
		}
	}
	m.out.mu.Lock()
	o.since = o.since.Add(time.Since(start))
	m.out.mu.Unlock()
	return true
}

// waitForSmall is the same for something smaller than a message.
func (m *Manager) waitForSmall(ctx context.Context, pace Pace, accountID string) bool {
	return pace.AtOnce <= 0 || m.paces.queueOf(accountID, queueSmall, pace.small()).turn(ctx)
}
