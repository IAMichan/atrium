package demo

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/networks"
	"github.com/IAMichan/atrium/core/internal/store"
)

// Nobody is there to call in the demo, so the other side is an echo: it sends back what it hears
// and sees a moment later. That also shows whether the microphone and the camera work. In a group
// people come in one after the other, and most of them send the picture back.

// Calls has the calls of the demo.
func (s *Sim) Calls() *calls.Book { return s.calls }

// StartCall lets it ring for a moment and then answers.
func (s *Sim) StartCall(_ context.Context, ch *model.Chat, video bool, client string, people []string) (*model.Call, error) {
	if !ch.Capabilities.Call {
		return nil, errors.New("Atrium cannot call in this chat")
	}
	var to []person
	if ch.Kind != "dm" {
		for _, p := range s.members(ch) {
			if len(people) == 0 || slices.Contains(people, p.id) {
				to = append(to, p)
			}
		}
		if len(to) > maxOthers {
			return nil, errors.New("There are too many people in this group to call them all. Choose who to call")
		}
		if len(to) == 0 {
			return nil, errors.New("There is nobody else in this group to call")
		}
	}
	e := s.open(ch, model.Call{Video: video, Outgoing: true, Client: client})
	if ch.Kind == "dm" {
		s.after(3*time.Second, func(context.Context) { e.c.Progress(calls.Connecting) })
		s.after(3500*time.Millisecond, func(context.Context) { e.active() })
	} else {
		e.ask(to)
	}
	info := e.c.Info()
	return &info, nil
}

func (s *Sim) open(ch *model.Chat, info model.Call) *echo {
	info.AccountID, info.Network, info.ChatID, info.Name, info.AvatarURL = ch.AccountID, ch.Network, ch.ID, ch.Title, ch.AvatarURL
	info.Group = ch.Kind != "dm"
	info.AddMembersOnly = info.Group && ch.Network == "telegram"
	e := &echo{s: s, ch: ch, line: make(chan late, 4096)}
	s.calls.Open(info, func(c *calls.Call) calls.Line { e.c = c; return e })
	go e.play()
	go s.keepLine(e.c, ch)
	return e
}

// ring makes somebody call, for whoever asked them to.
func (s *Sim) ring(ch *model.Chat, video bool) {
	e := s.open(ch, model.Call{Video: video, PeerVideo: video && ch.Kind == "dm"})
	if ch.Kind != "dm" {
		e.enter(s.members(ch)[0], false)
	}
}

// keepLine leaves a line in the chat once the call is over.
func (s *Sim) keepLine(c *calls.Call, ch *model.Chat) {
	select {
	case <-c.Done():
	case <-s.ctx.Done():
		return
	}
	info := c.Info()
	n := store.NewMessage{ID: s.nextID(), ChatID: ch.ID, IsMe: info.Outgoing, Timestamp: info.CreatedAt, CountUnread: true}
	if !info.Outgoing {
		n.SenderID, n.SenderName = ch.OtherRemoteID, ch.Title
		if ch.Kind != "dm" {
			who := s.members(ch)[0]
			n.SenderID, n.SenderName = who.id, who.name
		}
	}
	n.SetCall(c.Record())
	_, _ = s.store.InsertMessage(s.ctx, n)
}

// echoDelay is long enough to hear that it is an echo.
const echoDelay = 800 * time.Millisecond

// maxOthers is how many other people fit in a call, the same as on WhatsApp.
const maxOthers = 31

type echo struct {
	s    *Sim
	c    *calls.Call
	ch   *model.Chat
	line chan late // in the order in which it came: a picture builds on the one before it

	mu    sync.Mutex
	image bool   // a picture came in
	last  uint32 // the last model.CallPerson.Stream
}

func (e *echo) active() {
	e.c.Progress(calls.Active)
	e.c.Update(func(c *model.Call) {
		c.CanAdd = c.Group || c.Network == "whatsapp"
		c.CanRaise = c.Group && c.Network == "whatsapp"
	})
}

type late struct {
	f  calls.Frame
	at time.Time
}

// play sends back what came in, a moment later.
func (e *echo) play() {
	for {
		select {
		case <-e.c.Done():
			return
		case <-e.s.ctx.Done():
			return
		case l := <-e.line:
			time.Sleep(time.Until(l.at))
			e.c.Push(l.f)
		}
	}
}

func (e *echo) later(f calls.Frame) {
	select {
	case e.line <- late{f, time.Now().Add(echoDelay)}:
	default: // nobody takes it; a call has no use for old sound
	}
}

func (e *echo) Answer(context.Context) error {
	e.s.after(500*time.Millisecond, func(context.Context) {
		e.active()
		if e.c.Info().Group {
			e.ask(e.s.members(e.ch)[1:])
		}
	})
	return nil
}

func (e *echo) End(string)      {}
func (e *echo) Mute(bool) error { return nil }

// Share needs nothing: a screen comes back like any picture.
func (e *echo) Share(bool) error { return nil }

func (e *echo) Camera(on bool) error {
	if !on {
		e.mu.Lock()
		e.image = false
		e.mu.Unlock()
		e.show()
	}
	return nil
}

// Raise raises the hand of the user, and a moment later that of somebody else.
func (e *echo) Raise(up bool) error {
	e.c.Update(func(c *model.Call) { c.Hand = up })
	e.s.after(2*time.Second, func(context.Context) {
		e.c.Update(func(c *model.Call) {
			c.People = slices.Clone(c.People)
			if len(c.People) > 0 {
				c.People[0].Hand = up
			}
		})
	})
	return nil
}

// Add asks more people to join. A call with one person becomes one of a group.
func (e *echo) Add(_ context.Context, ids []string) error {
	in := e.c.Info().People
	var to []person
	from := e.s.directory(e.ch.AccountID)
	if e.ch.Kind != "dm" {
		from = append(from, e.s.members(e.ch)...)
	}
	for _, id := range ids {
		i := slices.IndexFunc(from, func(p person) bool { return p.id == id })
		if i < 0 {
			return errors.New("This person cannot be asked to join")
		}
		if id != e.ch.OtherRemoteID && !slices.ContainsFunc(in, func(p model.CallPerson) bool { return p.ID == id }) {
			to = append(to, from[i])
		}
	}
	if len(in)+len(to) > maxOthers {
		return errors.New("No more people fit in this call")
	}
	if !e.c.Info().Group && len(to) > 0 {
		e.enter(person{id: e.ch.OtherRemoteID, name: e.ch.Title}, true)
		e.show()
	}
	e.ask(to)
	return nil
}

// ask rings people, who come in one after the other.
func (e *echo) ask(to []person) {
	for i, p := range to {
		if e.ch.Network != "telegram" { // where nobody is rung
			e.enter(p, false)
		}
		e.s.after(time.Duration(2500+1500*i)*time.Millisecond, func(context.Context) {
			e.enter(p, true)
			e.active()
			e.show()
		})
	}
}

// enter puts somebody in the list, or changes that they are in the call.
func (e *echo) enter(p person, connected bool) {
	e.mu.Lock()
	e.last++
	one := model.CallPerson{ID: p.id, Name: p.name, AvatarURL: model.MediaURL(e.s.faces[p.name]), State: calls.PersonRinging, Stream: e.last}
	e.mu.Unlock()
	e.c.Update(func(c *model.Call) {
		c.Group = true
		i := slices.IndexFunc(c.People, func(x model.CallPerson) bool { return x.ID == p.id })
		if i < 0 {
			i, c.People = len(c.People), append(c.People, one)
		}
		if connected {
			c.People[i].State = calls.PersonConnected
			c.People[i].Muted = i%3 == 1
		}
	})
}

// show says whose camera is on: that of most people, as long as the user has theirs on.
func (e *echo) show() {
	e.mu.Lock()
	image := e.image
	e.mu.Unlock()
	e.c.Update(func(c *model.Call) {
		c.PeerVideo = image && !c.Group
		for i := range c.People {
			c.People[i].Video = image && c.People[i].State == calls.PersonConnected && i%3 != 2
		}
	})
}

func (e *echo) Receive(f calls.Frame) {
	if f.Kind == calls.Signal {
		return
	}
	if f.Kind == calls.Video && f.Key {
		e.mu.Lock()
		first := !e.image
		e.image = true
		e.mu.Unlock()
		if first {
			e.show()
		}
	}
	info := e.c.Info()
	if f.Kind == calls.Audio || !info.Group {
		f.Stamp = 0
		e.later(f)
		return
	}
	for _, p := range info.People {
		if p.Video {
			of := f
			of.Stamp = p.Stream
			e.later(of)
		}
	}
}

// capsOf is what a network can do, with calls on the networks where Atrium has them.
func capsOf(network, kind string) model.ChatCapabilities {
	caps := networks.Caps(network, kind)
	if (kind == "dm" || kind == "group") && (network == "whatsapp" || network == "telegram") {
		caps.Call, caps.VideoCall = true, true
	}
	return caps
}
