package bridges

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"go.mau.fi/mautrix-telegram/pkg/gotd/tgerr"
	"golang.org/x/time/rate"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/id"

	"github.com/IAMichan/atrium/core/internal/store"
)

// A network mostly gives a warning before it blocks an account: it refuses something because it was too
// much. Going on at the same speed is what turns that into a ban. So after a warning the account rests
// for a moment, and longer each time, and then goes slower for some hours. What the user sends meanwhile
// waits for its turn. After a block that was over it goes slower for days.

const (
	restFirst = time.Minute
	// restMost is the longest that messages wait. A network can ask for more, but that may be about one
	// thing only, such as looking up names; then it says so again.
	restMost = 15 * time.Minute
	// reachRestMost is the same for reaching new people.
	reachRestMost = 24 * time.Hour
	slowAfterWarn = 2 * time.Hour
	// slowAfterLimit is for a network that keeps an account from writing to new people.
	slowAfterLimit = 24 * time.Hour
	slowAfterBlock = 3 * 24 * time.Hour
	// slowBy is how many times slower it goes.
	slowBy = 3

	strainSend  = "send"
	strainReach = "reach"

	pacesState = "paces" // in the store
)

// strain is how much a network has complained about an account lately.
type strain struct {
	mu    sync.Mutex
	until time.Time // nothing goes before this
	slow  time.Time // it goes slower before this
	times int       // warnings in a row
}

// warn notes that something was too much. asked is how long the network wants to be left alone, 0 when
// it does not say.
func (s *strain) warn(now time.Time, asked, most time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if now.Before(s.until) { // it was on its way already when the first was refused
		s.until = later(s.until, now.Add(min(asked, most)))
	} else {
		if now.After(s.slow) {
			s.times = 0
		}
		s.until = now.Add(min(max(asked, restFirst<<min(s.times, 8)), most))
		s.times++
	}
	s.slow = later(s.slow, s.until.Add(slowAfterWarn))
}

// slowFor makes it go slower without a rest.
func (s *strain) slowFor(now time.Time, d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.slow = later(s.slow, now.Add(d))
}

func (s *strain) rest(now time.Time) time.Duration {
	s.mu.Lock()
	defer s.mu.Unlock()
	return max(0, s.until.Sub(now))
}

func (s *strain) slower(now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if now.Before(s.slow) {
		return slowBy
	}
	return 1
}

func later(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

// strainOf needs p.mu.
func (p *paces) strainOf(accountID, kind string) *strain {
	key := keyOf(accountID, kind)
	s := p.strains[key]
	if s == nil {
		s = &strain{}
		if p.strains == nil {
			p.strains = make(map[string]*strain)
		}
		p.strains[key] = s
	}
	return s
}

func (p *paces) strain(accountID, kind string) *strain {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.strainOf(accountID, kind)
}

func (p *paces) restOf(accountID, kind string, now time.Time) time.Duration {
	return p.strain(accountID, kind).rest(now)
}

func (p *paces) slowerOf(accountID string) int {
	return p.strain(accountID, strainSend).slower(time.Now())
}

// tooMuch are the words of the connectors, and of the networks themselves, for a warning.
var tooMuch = []string{"rate limit", "ratelimit", "rate-overlimit", "too many requests", "flood_wait", "flood_premium_wait", "peer_flood"}

// isTooMuch tells whether a network refused something because it was too much, and how long it wants to
// be left alone if it says.
func isTooMuch(err error, said string) (asked time.Duration, yes bool) {
	if err != nil {
		if d, ok := tgerr.AsFloodWait(err); ok {
			return d, true
		}
		said += "\n" + err.Error()
	}
	said = strings.ToLower(said)
	for _, words := range tooMuch {
		if strings.Contains(said, words) {
			return 0, true
		}
	}
	return 0, false
}

// heardSending looks for a warning in why something was not sent.
func (m *Manager) heardSending(ctx context.Context, room id.RoomID, st *bridgev2.MessageStatus) {
	asked, warned := isTooMuch(st.InternalError, st.Message)
	limited := strings.Contains(st.Message, "restricted your account from messaging new contacts") // WhatsApp
	if !warned && !limited {
		return
	}
	accountID := m.accountForChat(ctx, store.ChatIDFromRoom(string(room)))
	if accountID == "" {
		return
	}
	now := time.Now()
	if warned {
		m.paces.strain(accountID, strainSend).warn(now, asked, restMost)
	} else {
		m.paces.strain(accountID, strainSend).slowFor(now, slowAfterLimit)
	}
	m.log.Warn().Str("account_id", accountID).Dur("asked", asked).Msg("The network says it is too much, going slower")
	m.paces.keep()
}

// heardReaching does the same for looking up people and starting chats. Chatting goes on.
func (m *Manager) heardReaching(accountID string, err error) {
	if err == nil {
		return
	}
	asked, warned := isTooMuch(err, "")
	if !warned {
		return
	}
	m.paces.strain(accountID, strainReach).warn(time.Now(), asked, reachRestMost)
	m.log.Warn().Str("account_id", accountID).Dur("asked", asked).Msg("The network says it is too much, waiting with new people")
	m.paces.keep()
}

// heardState makes an account go slower after the network blocked it for a while, or limited it.
func (m *Manager) heardState(accountID string, st *status.BridgeState) {
	switch st.Error {
	case "wa-temporary-ban", "ig-account-restricted", "fb-checkpoint-required":
		m.paces.strain(accountID, strainSend).slowFor(time.Now(), slowAfterBlock)
		m.paces.keep()
	}
}

// What is kept for after a restart: the warnings, and how many new people an account reached. Otherwise
// closing Atrium would be a way around both. Messages are not in there: they have it all back in a
// minute. An account is only its ID here.
type keptPaces struct {
	Strains map[string]keptStrain `json:"strains,omitempty"`
	Reaches map[string]keptReach  `json:"reaches,omitempty"`
}

type keptStrain struct {
	Until time.Time `json:"until"`
	Slow  time.Time `json:"slow"`
	Times int       `json:"times"`
}

type keptReach struct {
	At   time.Time `json:"at"`
	Left int       `json:"left"`
}

// startReaches are the ones to keep. The others are back within half an hour.
var startReaches = []reach{reachStart, reachStartDay}

func (p *paces) keep() {
	if p.save == nil {
		return
	}
	p.saving.Lock() // so that an older state is not written after a newer one
	defer p.saving.Unlock()
	raw, err := json.Marshal(p.kept(time.Now()))
	if err == nil {
		p.save(string(raw))
	}
}

func (p *paces) kept(now time.Time) keptPaces {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := keptPaces{Strains: map[string]keptStrain{}, Reaches: map[string]keptReach{}}
	for key, s := range p.strains {
		s.mu.Lock()
		if now.Before(s.slow) {
			out.Strains[key] = keptStrain{s.until, s.slow, s.times}
		}
		s.mu.Unlock()
	}
	for key, l := range p.reaches {
		for _, r := range startReaches {
			if left := int(l.TokensAt(now)); strings.HasSuffix(key, "/"+r.key) && left < r.atOnce {
				out.Reaches[key] = keptReach{now, max(0, left)}
			}
		}
	}
	return out
}

func (p *paces) restore(raw string) error {
	var in keptPaces
	if raw == "" {
		return nil
	}
	if err := json.Unmarshal([]byte(raw), &in); err != nil {
		return err
	}
	for key, k := range in.Strains {
		if accountID, kind, ok := strings.Cut(key, "/"); ok {
			s := p.strain(accountID, kind)
			s.mu.Lock()
			s.until, s.slow, s.times = k.Until, k.Slow, k.Times
			s.mu.Unlock()
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	for key, k := range in.Reaches {
		for _, r := range startReaches {
			if !strings.HasSuffix(key, "/"+r.key) {
				continue
			}
			l := rate.NewLimiter(rate.Every(r.every), r.atOnce)
			l.AllowN(k.At, min(r.atOnce, max(0, r.atOnce-k.Left)))
			if p.reaches == nil {
				p.reaches = make(map[string]*rate.Limiter)
			}
			p.reaches[key] = l
		}
	}
	return nil
}

// keepPaces reads what was kept, and keeps it from now on.
func (m *Manager) keepPaces(ctx context.Context) {
	raw, err := m.store.CoreState(ctx, pacesState)
	if err == nil {
		err = m.paces.restore(raw)
	}
	if err != nil {
		m.log.Warn().Err(err).Msg("Could not read the pace of the accounts")
	}
	m.paces.save = func(raw string) {
		if err := m.store.SetCoreState(ctx, pacesState, raw); err != nil && ctx.Err() == nil {
			m.log.Warn().Err(err).Msg("Could not keep the pace of the accounts")
		}
	}
}
