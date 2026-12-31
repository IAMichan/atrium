package bridges

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"go.mau.fi/mautrix-telegram/pkg/gotd/tgerr"
	"golang.org/x/time/rate"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestAWarningIsRecognized(t *testing.T) {
	for _, c := range []struct {
		err   error
		said  string
		asked time.Duration
		yes   bool
	}{
		{errors.New("x"), "rate limited by Instagram", 0, true},
		{fmt.Errorf("send: %w", tgerr.New(420, "FLOOD_WAIT_359")), "", 359 * time.Second, true},
		{tgerr.New(400, "PEER_FLOOD"), "", 0, true},
		{errors.New("info query returned status 429: rate-overlimit"), "", 0, true},
		{errors.New("not connected"), "no response from Instagram", 0, false},
		{nil, "", 0, false},
	} {
		if asked, yes := isTooMuch(c.err, c.said); asked != c.asked || yes != c.yes {
			t.Errorf("%v %q: %s %v", c.err, c.said, asked, yes)
		}
	}
}

func TestEachWarningRestsLonger(t *testing.T) {
	var s strain
	now := time.Now()
	s.warn(now, 0, restMost)
	s.warn(now.Add(time.Second), 0, restMost) // was on its way already
	if got := s.rest(now); got != restFirst {
		t.Errorf("the first rest is %s", got)
	}
	now = now.Add(restFirst)
	s.warn(now, 0, restMost)
	if got := s.rest(now); got != 2*restFirst {
		t.Errorf("the second rest is %s", got)
	}
	now = now.Add(2 * restFirst)
	s.warn(now, 10*time.Hour, restMost)
	if got := s.rest(now); got != restMost {
		t.Errorf("the longest rest is %s", got)
	}
	if now = now.Add(restMost); s.rest(now) != 0 || s.slower(now) != slowBy {
		t.Error("it does not go on slower after the rest")
	}
	if now = now.Add(slowAfterWarn + time.Second); s.slower(now) != 1 {
		t.Error("it stays slow")
	}
	s.warn(now, 0, restMost)
	if got := s.rest(now); got != restFirst {
		t.Errorf("a warning much later rests %s", got)
	}
}

func TestMessagesWaitAfterAWarning(t *testing.T) {
	m, st, c, chat := startLine(t)
	nb, err := m.net(chat.Network)
	if err != nil {
		t.Fatal(err)
	}
	nb.conn.Pace = chatPace
	c.failNext = []error{bridgev2.WrapErrorInStatus(errors.New("status 429")).WithMessage("rate limited by Signal, try again later")}
	first := sendText(t, m, chat, "one")
	waitStatus(t, st, first.ID, model.StatusFailed)
	if rest := m.paces.restOf(chat.AccountID, strainSend, time.Now()); rest <= 0 || rest > restFirst {
		t.Fatalf("the account rests %s", rest)
	}
	second := sendText(t, m, chat, "two")
	time.Sleep(300 * time.Millisecond)
	if msg, err := st.GetMessage(context.Background(), second.ID); err != nil || msg.Status != model.StatusPending {
		t.Fatalf("the next message did not wait: %+v %v", msg, err)
	}
	if got := c.texts(); len(got) != 0 {
		t.Errorf("sent %v", got)
	}
	if raw, err := st.CoreState(context.Background(), pacesState); err != nil || raw == "" {
		t.Errorf("the warning is not kept: %q %v", raw, err)
	}
}

func TestAQueueGoesOnSlowerAfterItsRest(t *testing.T) {
	var p paces
	s := p.strain("a", strainSend)
	now := time.Now()
	s.until, s.slow = now.Add(200*time.Millisecond), now.Add(time.Hour)
	q := p.queueOf("a", queueSend, Pace{AtOnce: 3, Every: 100 * time.Millisecond})
	for range 2 {
		if !q.turn(t.Context()) {
			t.Fatal("no turn")
		}
	}
	if took := time.Since(now); took < 450*time.Millisecond {
		t.Errorf("two went in %s", took)
	}
	small := p.queueOf("a", queueSmall, Pace{AtOnce: 3, Every: time.Second})
	s.until = time.Now().Add(time.Hour)
	if small.adjust() != 0 {
		t.Error("small things stand still")
	}
}

func TestOnlyTurningToAnotherChatCounts(t *testing.T) {
	var p paces
	if !p.newTo("a") || !p.newTo("b") || p.newTo("a") {
		t.Error("a chat counts once")
	}
	p.wrote["a"] = time.Now().Add(-inChatFor - time.Second)
	if !p.newTo("a") {
		t.Error("much later it counts again")
	}
}

func TestLimitsStayAfterARestart(t *testing.T) {
	var p, next paces
	var raw string
	p.save = func(s string) { raw = s }
	for range reachStart.atOnce {
		if err := p.mayStart("a", chatPace); err != nil {
			t.Fatal(err)
		}
	}
	p.strain("b", strainReach).warn(time.Now(), time.Hour, reachRestMost)
	p.keep()
	if err := next.restore(raw); err != nil {
		t.Fatal(err)
	}
	if next.mayStart("a", chatPace) == nil {
		t.Error("a restart gives new chats back")
	}
	if next.mayReach("b", chatPace, reachFind) == nil {
		t.Error("a restart forgets a warning")
	}
	if err := next.mayStart("c", chatPace); err != nil {
		t.Errorf("another account: %v", err)
	}
	if left := next.reaches[keyOf("a", "day")].Tokens(); left < 39 || left > 41 {
		t.Errorf("%v left for the day", left)
	}
}

func TestADayHasALimitForNewChats(t *testing.T) {
	var p paces
	p.reaches = map[string]*rate.Limiter{keyOf("a", "day"): rate.NewLimiter(rate.Every(time.Hour), 1)}
	if err := p.mayStart("a", chatPace); err != nil {
		t.Fatal(err)
	}
	if p.mayStart("a", chatPace) == nil {
		t.Error("the day has no limit")
	}
	if left := p.reaches[keyOf("a", "start")].Tokens(); left < 18.9 {
		t.Errorf("a refused chat counted: %v left", left)
	}
}

func TestABlockMakesItSlowForDays(t *testing.T) {
	var m Manager
	m.heardState("a", &status.BridgeState{Error: "wa-temporary-ban"})
	s := m.paces.strain("a", strainSend)
	if now := time.Now(); s.rest(now) != 0 || s.slower(now.Add(2*24*time.Hour)) != slowBy {
		t.Error("nothing changed after a block")
	}
}
