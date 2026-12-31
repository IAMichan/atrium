package meowcaller

import (
	"bytes"
	"errors"
	"io"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"
	waBinary "go.mau.fi/whatsmeow/binary"
)

// started counts how often the media of a call began.
type started struct {
	mu   sync.Mutex
	n    int
	boom bool // the media panics right away
}

func (s *started) Run(_ *zerolog.Event, _ zerolog.Level, msg string) {
	if msg != "starting media" {
		if s.boom && strings.HasPrefix(msg, "connecting media transport") {
			panic("the words of somebody")
		}
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.n++
}

func (s *started) times() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.n
}

// ringingIn is a call that rings here. Its media ends by itself, because there is no network.
func ringingIn(t *testing.T) (*engine, *Call, *started) {
	t.Helper()
	e, call, _ := ringingOut(t)
	seen := &started{}
	e.c.log = zerolog.New(io.Discard).Hook(seen)
	e.c.mediaPacketConn = func(*net.UDPAddr) (net.PacketConn, error) { return nil, errors.New("no network in a test") }
	m := e.calls[testCall]
	m.direction, m.from, m.creator, m.rungDevices, m.offeredDevices = CallDirectionIncoming, laptop, laptop, nil, nil
	call.phase = CallPhaseRinging
	return e, call, seen
}

func relayOf(name string) *waBinary.Node {
	return &waBinary.Node{Tag: "transport", Content: []waBinary.Node{{Tag: "relay", Attrs: waBinary.Attrs{"uuid": name}}}}
}

func TestMediaWaitsForTheAnswer(t *testing.T) {
	key := bytes.Repeat([]byte{1}, 32)
	inGroupCall := func(e *engine) {
		e.applyGroupUpdate(groupCallUpdate{CallID: testCall, TransactionID: 1, Relay: &groupCallRelay{
			Endpoints: []groupCallRelayEndpoint{{IPv4: "127.0.0.1", Port: 9}},
		}})
	}
	epoch := func(e *engine) {
		if err := e.installGroupEpoch(testCall, 1, key); err != nil {
			t.Error(err)
		}
	}
	withKey := func(e *engine) { e.calls[testCall].callKey = key }
	relay := func(e *engine) { e.onPeerRelay(testCall, relayOf("a")) }
	for name, steps := range map[string][2]func(*engine){
		"one person":                    {withKey, relay},
		"one person, relay after":       {withKey, nil},
		"group, relay before the key":   {inGroupCall, epoch},
		"group, the key after answered": {inGroupCall, nil},
	} {
		t.Run(name, func(t *testing.T) {
			e, call, seen := ringingIn(t)
			for _, step := range steps {
				if step != nil {
					step(e)
				}
			}
			if seen.times() != 0 || call.State() != CallPhaseRinging {
				t.Fatalf("media began %d times before the answer, %v", seen.times(), call.State())
			}
			if err := call.Answer(); err != nil {
				t.Fatal(err)
			}
			if steps[1] == nil {
				if seen.times() != 0 {
					t.Fatal("media began without all it needs")
				}
				if strings.HasPrefix(name, "group") {
					epoch(e)
				} else {
					relay(e)
				}
			}
			if seen.times() != 1 {
				t.Errorf("media began %d times after the answer", seen.times())
			}
		})
	}
}

func TestOutgoingMediaDoesNotWait(t *testing.T) {
	e, _, _ := ringingOut(t)
	seen := &started{}
	e.c.log = zerolog.New(io.Discard).Hook(seen)
	e.calls[testCall].callKey = bytes.Repeat([]byte{1}, 32)
	e.onRelay(testCall, relayOf("a"))
	if seen.times() != 1 {
		t.Errorf("media began %d times", seen.times())
	}
}

func TestRelayOfTheOfferStaysWhileItRings(t *testing.T) {
	e, _, _ := ringingIn(t)
	m := e.calls[testCall]
	offered := &relayData{}
	m.relay = offered
	e.onPeerRelay(testCall, relayOf("other"))
	if m.relay != offered {
		t.Error("the relay of the offer was replaced before the answer")
	}
	e.startAnswered(testCall) // there is no key, so nothing begins
	e.onPeerRelay(testCall, relayOf("other"))
	if m.relay == offered {
		t.Error("a relay after the answer was not taken")
	}
}

func TestPanicInMediaEndsOnlyThatCall(t *testing.T) {
	for name, begin := range map[string]func(*engine, *engineCall){
		"in the loop": func(e *engine, m *engineCall) {
			m.callKey = bytes.Repeat([]byte{1}, 32)
			m.relay = &relayData{endpoints: []relayEndpoint{{addresses: []relayAddress{{ipv4: "127.0.0.1", port: 9}}}}}
			e.maybeStartMedia(testCall)
		},
		"next to it": func(e *engine, m *engineCall) {
			go func() {
				defer e.guardMedia(testCall, m)
				panic("the words of somebody")
			}()
		},
	} {
		t.Run(name, func(t *testing.T) {
			e, call, _ := ringingOut(t)
			var out bytes.Buffer
			e.c.log = zerolog.New(&out).Hook(&started{boom: true})
			e.calls["other"] = &engineCall{}
			ended := make(chan string, 1)
			call.OnEnd(func(reason string) { ended <- reason })
			begin(e, e.calls[testCall])
			select {
			case reason := <-ended:
				if reason != "media_lost" {
					t.Error(reason)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("the call did not end")
			}
			if e.lookup(testCall) != nil || e.lookup("other") == nil {
				t.Error("not only that call ended")
			}
			if strings.Contains(out.String(), "somebody") || !strings.Contains(out.String(), "stopped by a panic") {
				t.Error(out.String())
			}
		})
	}
}
