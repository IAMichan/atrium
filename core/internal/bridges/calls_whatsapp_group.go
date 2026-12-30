package bridges

import (
	"context"
	"errors"
	"time"

	"github.com/purpshell/meowcaller"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/model"
)

// A WhatsApp call with more people. It is one from the start when a group is called, and a call with
// one person becomes one when somebody adds another.

// waPersonState translates what WhatsApp says of somebody in a group call. It is "" for who left, did
// not answer or declined.
func waPersonState(said string) string {
	switch said {
	case "connected":
		return calls.PersonConnected
	case "outgoing", "invited", "ringing", "receipt", "preaccept", "accept", "connecting", "incoming", "pending":
		return calls.PersonRinging
	}
	return ""
}

// group brings the list of people up to date.
func (l *waCall) group() {
	s, ok := l.call.GroupState()
	if !ok {
		return
	}
	l.turns.Lock()
	defer l.turns.Unlock()
	elsewhere := false
	ids, state := []string{}, map[string]string{}
	for _, p := range s.Participants {
		is := waPersonState(p.State)
		if l.own(p.JID) || l.own(p.PN) {
			elsewhere = elsewhere || is == calls.PersonConnected
			continue
		}
		if id := string(waid.MakeUserID(p.JID.ToNonAD())); id != "" && is != "" {
			ids, state[id] = append(ids, id), is
		}
	}
	l.roster.set(ids, state)
	l.with(func(c *calls.Call) {
		// Until it is answered here, the user can only be in the call with another device.
		if i := c.Info(); elsewhere && !i.Outgoing && i.State == calls.Ringing {
			l.call.Forget("accepted_elsewhere")
			return
		}
		l.list(c)
		if c.Info().Outgoing && l.roster.connected() {
			c.Progress(calls.Connecting)
		}
	})
}

// list gives the app the people as they are now. It ends the call a moment after everybody left.
func (l *waCall) list(c *calls.Call) {
	if i := c.Info(); !i.Group { // what is known of the one person who was there
		id := string(waid.MakeUserID(l.call.Peer().ToNonAD()))
		l.roster.change(id, func(m *member) { m.person.Muted, m.person.Rotation = i.PeerMuted, i.PeerRotation })
	}
	people := l.roster.people()
	c.Update(func(i *model.Call) {
		i.Group, i.People, i.PeerVideo, i.PeerMuted = true, people, false, false
		i.CanRaise = i.CanAdd // both once the call is ready
	})
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.alone != nil {
		l.alone.Stop()
		l.alone = nil
	}
	if l.roster.left() {
		l.alone = time.AfterFunc(aloneAfter, func() {
			if l.roster.left() {
				c.HangUp(calls.HungUp)
			}
		})
	}
}

func (l *waCall) relist() {
	l.turns.Lock()
	defer l.turns.Unlock()
	l.with(l.list)
}

// about changes what is known of one person in a group call.
func (l *waCall) about(jid types.JID, fn func(*member)) {
	id := string(waid.MakeUserID(jid.ToNonAD()))
	if id == "" || l.own(jid) {
		return
	}
	l.roster.change(id, fn)
	go l.relist()
}

// told hears about the microphone or the camera of somebody.
func (l *waCall) told(media meowcaller.ParticipantMedia) {
	l.about(media.Participant, func(m *member) {
		if media.Muted != nil {
			m.person.Muted = *media.Muted
		}
		if media.Video != nil {
			m.camera, m.saw = *media.Video, true
		}
	})
}

// raised hears that somebody, also the user, raised a hand or put it down.
func (l *waCall) raised(s meowcaller.HandRaiseState) {
	if l.own(s.Participant) {
		l.with(func(c *calls.Call) { c.Update(func(i *model.Call) { i.Hand = s.Raised }) })
		return
	}
	l.about(s.Participant, func(m *member) { m.person.Hand = s.Raised })
}

// Raise raises the hand of the user, or puts it down.
func (l *waCall) Raise(up bool) error { return l.call.SetHandRaised(up) }

// sees takes a picture of somebody in a group call.
func (l *waCall) sees(f meowcaller.ParticipantVideoFrame) {
	if !l.call.IsGroup() {
		return // see waPicture
	}
	id := string(waid.MakeUserID(f.Sender.ToNonAD()))
	if id == "" || l.own(f.Sender) {
		return
	}
	stream, first := l.roster.stream(id)
	turned := false
	l.roster.change(id, func(m *member) {
		if first { // their camera was on before the user came
			m.camera, m.saw = true, true
		}
		if turn := (f.Orientation & 3) * 90; f.Orientation >= 0 && m.person.Rotation != turn {
			m.person.Rotation, turned = turn, true
		}
	})
	if first || turned {
		go l.relist()
	}
	l.with(func(c *calls.Call) {
		c.Push(calls.Frame{Kind: calls.Video, Key: hasKeyPicture(f.AccessUnit), Stamp: stream, Data: f.AccessUnit})
	})
}

// refused hears that WhatsApp does not let somebody join.
func (l *waCall) refused(id string) {
	name := l.roster.refuse(id)
	l.with(func(c *calls.Call) {
		notAdded(c, name)
		if c.Info().Group {
			go l.relist()
		}
	})
}

// Add asks more people to join. The first goes out at once, so it is clear whether that works. The
// others follow one by one, because each has to say who is in the call by then.
func (l *waCall) Add(ctx context.Context, people []string) error {
	in := 0
	l.with(func(c *calls.Call) { in = max(1, len(c.Info().People)) })
	if in+len(people) > waMost {
		return errors.New("No more than 32 people fit in a WhatsApp call")
	}
	if err := l.invite(ctx, people[0]); err != nil {
		return errors.New("WhatsApp did not let this person join. Try again in a moment")
	}
	if len(people) > 1 {
		go func() {
			for i, id := range people[1:] {
				l.settled(people[i])
				if err := l.invite(l.m.ctx, id); err != nil {
					l.refused(id)
				}
			}
		}()
	}
	return nil
}

func (l *waCall) invite(ctx context.Context, id string) error {
	jid := waid.ParseUserID(networkid.UserID(id))
	if l.inRoster(id) {
		if l.roster.state(id) != "" {
			return nil // already there, or it rings
		}
		if err := l.call.RingParticipant(ctx, jid.String()); err != nil {
			return err
		}
	} else if err := l.call.AddParticipant(ctx, jid.String()); err != nil {
		return err
	}
	l.with(func(c *calls.Call) {
		if c.Info().Group {
			l.roster.ask(id)
			l.relist()
			// They are taken off the list again when WhatsApp never says anything about them.
			time.AfterFunc(askedFor+time.Second, l.group)
		}
	})
	return nil
}

// inRoster says whether WhatsApp knows somebody in this call, also when they left or did not answer.
func (l *waCall) inRoster(id string) bool {
	s, _ := l.call.GroupState()
	for _, p := range s.Participants {
		if id == string(waid.MakeUserID(p.JID.ToNonAD())) || id == string(waid.MakeUserID(p.PN.ToNonAD())) {
			return true
		}
	}
	return false
}

// settled waits until WhatsApp says that somebody was asked, but not for long.
func (l *waCall) settled(id string) {
	for range 30 {
		if l.inRoster(id) {
			return
		}
		select {
		case <-time.After(100 * time.Millisecond):
		case <-l.m.ctx.Done():
			return
		}
	}
}
