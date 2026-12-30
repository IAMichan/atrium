package calls

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
)

const app = "app-one-1"

type fakeLine struct {
	mu    sync.Mutex
	got   []Frame
	ended []string
	fail  error
	said  []string
}

func (l *fakeLine) Answer(context.Context) error { return l.fail }
func (l *fakeLine) Mute(bool) error              { return nil }
func (l *fakeLine) Camera(on bool) error         { return l.say("camera", on) }
func (l *fakeLine) Share(on bool) error          { return l.say("screen", on) }

func (l *fakeLine) say(what string, on bool) error {
	l.said = append(l.said, fmt.Sprint(what, " ", on))
	return l.fail
}

func (l *fakeLine) End(reason string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.ended = append(l.ended, reason)
}

func (l *fakeLine) Receive(f Frame) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.got = append(l.got, f)
}

func (l *fakeLine) reasons() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.ended...)
}

func fast(t *testing.T) {
	t.Helper()
	was := []time.Duration{ringOut, ringIn, connectWithin, silence, hold}
	t.Cleanup(func() { ringOut, ringIn, connectWithin, silence, hold = was[0], was[1], was[2], was[3], was[4] })
	ringOut, ringIn, connectWithin, silence, hold = time.Hour, time.Hour, time.Hour, time.Hour, 20*time.Millisecond
}

func open(info model.Call) (*Book, *Call, *fakeLine) {
	l := &fakeLine{}
	b := NewBook(func(string, any) {})
	return b, b.Open(info, func(*Call) Line { return l }), l
}

func TestFrames(t *testing.T) {
	in := []Frame{{Kind: Audio, Data: []byte{1, 2}}, {Kind: Video, Key: true, Stamp: 33, Data: []byte{3}}, {Kind: Signal, Stamp: 7}}
	var raw []byte
	for _, f := range in {
		raw = AppendFrame(raw, f)
	}
	out, err := ParseFrames(raw)
	if err != nil || len(out) != 3 || !out[1].Key || out[1].Stamp != 33 || string(out[0].Data) != "\x01\x02" || out[2].Stamp != 7 {
		t.Fatalf("%+v %v", out, err)
	}
	for _, bad := range [][]byte{raw[:len(raw)-1], {1}, {1, 0, 255, 255, 255, 255, 0, 0, 0, 0}} {
		if _, err := ParseFrames(bad); err == nil {
			t.Errorf("%v was taken", bad)
		}
	}
}

func TestOnlyOneAppAnswers(t *testing.T) {
	fast(t)
	_, c, _ := open(model.Call{})
	if err := c.Answer(t.Context(), app); err != nil {
		t.Fatal(err)
	}
	if err := c.Answer(t.Context(), "app-two-2"); !errors.Is(err, ErrElsewhere) {
		t.Fatal(err)
	}
	if err := c.Send("app-two-2", nil); !errors.Is(err, ErrElsewhere) {
		t.Fatal(err)
	}
	if _, err := c.Pull(t.Context(), "app-two-2", 0); !errors.Is(err, ErrElsewhere) {
		t.Fatal(err)
	}
	c.HangUp(HungUp)
	if err := c.Send(app, nil); !errors.Is(err, ErrGone) {
		t.Fatal(err)
	}
}

func TestSharedScreen(t *testing.T) {
	fast(t)
	_, c, l := open(model.Call{Outgoing: true, Client: app})
	on, off := true, false
	// There is a picture before it is called a screen, and until it no longer is one.
	if err := errors.Join(c.Set(app, nil, &on, &on), c.Set(app, nil, &off, &off)); err != nil {
		t.Fatal(err)
	}
	if want := []string{"camera true", "screen true", "screen false", "camera false"}; !slices.Equal(l.said, want) {
		t.Fatal(l.said)
	}
	if err := c.Set("app-two-2", nil, nil, &on); !errors.Is(err, ErrElsewhere) {
		t.Fatal(err)
	}
	l.fail, l.said = errors.New("no"), nil
	if err := c.Set(app, nil, &on, &on); err == nil || len(l.said) != 1 {
		t.Fatal(err, l.said)
	}
}

func TestSignalsAreNotLost(t *testing.T) {
	fast(t)
	_, c, l := open(model.Call{Outgoing: true, Client: app})
	c.PushSignal("a")
	c.PushSignal("b")
	for range 2 { // the first answer got lost on the way
		raw, err := c.Pull(t.Context(), app, 0)
		got, _ := ParseFrames(raw)
		if err != nil || len(got) != 2 || got[1].Stamp != 2 || string(got[1].Data) != `"b"` {
			t.Fatalf("%+v %v", got, err)
		}
	}
	if raw, err := c.Pull(t.Context(), app, 2); err != nil || len(raw) != 0 {
		t.Fatalf("%v %v", raw, err)
	}
	for range 2 { // sent once more, because the answer got lost
		_ = c.Send(app, []Frame{{Kind: Signal, Stamp: 1, Data: []byte("{}")}})
	}
	if len(l.got) != 1 {
		t.Fatalf("%d signals came through", len(l.got))
	}
}

func TestSlowAppMissesOldMedia(t *testing.T) {
	fast(t)
	_, c, _ := open(model.Call{Outgoing: true, Client: app})
	for i := range 100 {
		c.Push(Frame{Kind: Audio, Data: []byte{byte(i)}})
	}
	c.Push(Frame{Kind: Video, Key: true})
	for range maxVideo { // one too many: they are of no use without the ones that were dropped
		c.Push(Frame{Kind: Video})
	}
	c.Push(Frame{Kind: Video})
	raw, err := c.Pull(t.Context(), app, 0)
	got, _ := ParseFrames(raw)
	if err != nil || len(got) != maxAudio || got[len(got)-1].Data[0] != 99 {
		t.Fatalf("%d frames, %v", len(got), err)
	}
	c.Push(Frame{Kind: Video})
	c.Push(Frame{Kind: Video, Key: true, Data: []byte("k")})
	raw, _ = c.Pull(t.Context(), app, 0)
	if got, _ = ParseFrames(raw); len(got) != 1 || !got[0].Key {
		t.Fatalf("%+v", got)
	}
}

func TestCallsEndByThemselves(t *testing.T) {
	soon := 30 * time.Millisecond
	for name, tc := range map[string]struct {
		info   model.Call
		set    func()
		do     func(*Call)
		reason string
	}{
		"nobody answers":     {model.Call{Outgoing: true, Client: app}, func() { ringOut = soon }, nil, NoAnswer},
		"the user does not":  {model.Call{}, func() { ringIn = soon }, nil, NoAnswer},
		"no connection":      {model.Call{Outgoing: true, Client: app}, func() { connectWithin = soon }, func(c *Call) { c.Progress(Connecting) }, Failed},
		"the app went away":  {model.Call{Outgoing: true, Client: app}, func() { silence = soon }, func(c *Call) { c.Progress(Active) }, Lost},
		"ringing is no loss": {model.Call{}, func() { silence, ringIn = soon, 4*soon }, nil, NoAnswer},
	} {
		t.Run(name, func(t *testing.T) {
			fast(t)
			silence = time.Second // how often it looks follows from this
			tc.set()
			b, c, l := open(tc.info)
			if tc.do != nil {
				tc.do(c)
			}
			select {
			case <-c.Done():
			case <-time.After(5 * time.Second):
				t.Fatal("it went on")
			}
			for range 100 {
				if len(l.reasons()) > 0 {
					break
				}
				time.Sleep(time.Millisecond)
			}
			if got := l.reasons(); c.Info().Reason != tc.reason || len(got) != 1 || got[0] != tc.reason || len(b.List()) != 0 {
				t.Fatalf("%+v, line %v", c.Info(), got)
			}
		})
	}
}

func TestProgressNeverGoesBack(t *testing.T) {
	fast(t)
	_, c, l := open(model.Call{Outgoing: true, Client: app})
	c.Progress(Active)
	c.Progress(Connecting)
	if i := c.Info(); i.State != Active || i.StartedAt == 0 {
		t.Fatalf("%+v", i)
	}
	if !c.Close(HungUp) || c.Close(Failed) {
		t.Fatal("it ended twice")
	}
	c.HangUp(Lost)
	c.Progress(Active)
	if i := c.Info(); i.State != Ended || i.Reason != HungUp || len(l.reasons()) != 0 {
		t.Fatalf("%+v %v", i, l.reasons())
	}
}

type groupLine struct {
	fakeLine
	added []string
}

func (l *groupLine) Add(_ context.Context, people []string) error {
	l.added = append(l.added, people...)
	return nil
}

func TestAdd(t *testing.T) {
	_, alone, _ := open(model.Call{Outgoing: true, Client: app, CanAdd: true})
	if err := alone.Add(t.Context(), app, []string{"ann"}); !errors.Is(err, ErrNoAdding) {
		t.Fatalf("a line that cannot do it: %v", err)
	}
	l := &groupLine{}
	c := NewBook(func(string, any) {}).Open(model.Call{Outgoing: true, Client: app}, func(*Call) Line { return l })
	if err := c.Add(t.Context(), app, []string{"ann"}); !errors.Is(err, ErrNoAdding) {
		t.Fatalf("too early: %v", err)
	}
	c.Update(func(i *model.Call) { i.CanAdd = true })
	if err := c.Add(t.Context(), "app-two-2", []string{"ann"}); err == nil {
		t.Fatal("another app could add somebody")
	}
	if err := c.Add(t.Context(), app, []string{"ann"}); err != nil || !slices.Equal(l.added, []string{"ann"}) {
		t.Fatalf("%v %v", err, l.added)
	}
}

type handLine struct{ fakeLine }

func (l *handLine) Raise(up bool) error { return l.say("hand", up) }

func TestRaise(t *testing.T) {
	_, alone, _ := open(model.Call{Outgoing: true, Client: app, CanRaise: true})
	if err := alone.Raise(app, true); !errors.Is(err, ErrNoHands) {
		t.Fatalf("a line that cannot do it: %v", err)
	}
	l := &handLine{}
	c := NewBook(func(string, any) {}).Open(model.Call{Outgoing: true, Client: app}, func(*Call) Line { return l })
	if err := c.Raise(app, true); !errors.Is(err, ErrNoHands) {
		t.Fatalf("not in this call: %v", err)
	}
	c.Update(func(i *model.Call) { i.CanRaise = true })
	if err := c.Raise("app-two-2", true); err == nil {
		t.Fatal("another app could raise the hand")
	}
	if err := c.Raise(app, true); err != nil || !slices.Equal(l.said, []string{"hand true"}) {
		t.Fatalf("%v %v", err, l.said)
	}
}

// TestPicturesOfPeople checks that a new picture of one person does not throw away those of another.
func TestPicturesOfPeople(t *testing.T) {
	_, c, _ := open(model.Call{Outgoing: true, Client: app})
	video := func(person uint32, key bool, data byte) {
		c.Push(Frame{Kind: Video, Key: key, Stamp: person, Data: []byte{data}})
	}
	video(1, true, 1)
	video(2, true, 2)
	video(1, false, 3)
	video(2, true, 4)
	raw, err := c.Pull(t.Context(), app, 0)
	if err != nil {
		t.Fatal(err)
	}
	frames, _ := ParseFrames(raw)
	var got []byte
	for _, f := range frames {
		got = append(got, byte(f.Stamp), f.Data[0])
	}
	if !slices.Equal(got, []byte{1, 1, 1, 3, 2, 4}) {
		t.Fatalf("%v", got)
	}
}

// TestPeopleAreNotShared checks that a list that was given out does not change afterwards.
func TestPeopleAreNotShared(t *testing.T) {
	told := 0
	c := NewBook(func(string, any) { told++ }).Open(model.Call{Group: true, People: []model.CallPerson{{ID: "ann"}}}, func(*Call) Line { return &fakeLine{} })
	before := c.Info()
	was := told
	c.Update(func(i *model.Call) { i.People[0].Muted = true })
	if before.People[0].Muted || !c.Info().People[0].Muted || told != was+1 {
		t.Fatalf("%+v %+v %d", before.People, c.Info().People, told-was)
	}
	c.Update(func(i *model.Call) { i.People[0].Muted = true })
	if told != was+1 {
		t.Error("nothing changed and the app was told")
	}
	if !c.Record().Group {
		t.Error("the line does not say that it was a group")
	}
}
