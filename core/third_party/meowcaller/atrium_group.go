package meowcaller

import (
	"context"
	"strconv"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"github.com/purpshell/meowcaller/signaling"
)

// This file is of Atrium, see ATRIUM.md. It has what a screen with everybody in a group call needs.

// ParticipantMedia is what one person in a group call told about their microphone or camera. What they
// did not tell is nil.
type ParticipantMedia struct {
	Participant types.JID
	Muted       *bool
	Video       *bool
}

// OnParticipantMedia registers a callback for the microphones and cameras of a group call. OnMuteState
// and OnVideoState hear nothing in one: they do not say who it is about.
func (c *Call) OnParticipantMedia(fn func(ParticipantMedia)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.onParticipant = fn
}

// OnInviteFailed registers a callback for somebody whom the server did not let into the call.
func (c *Call) OnInviteFailed(fn func(types.JID)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.onInviteFailed = fn
}

// GroupJID is the WhatsApp group that the call belongs to. It is empty for a call with people who were
// only put together for it.
func (c *Call) GroupJID() types.JID {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.groupJID
}

// IsGroup says whether there are, or can be, more than two people in the call.
func (c *Call) IsGroup() bool {
	if c == nil || c.eng == nil {
		return false
	}
	m := c.eng.lookup(c.id)
	if m == nil {
		return false
	}
	c.eng.mu.Lock()
	defer c.eng.mu.Unlock()
	return m.group
}

// Forget ends the call here and tells nobody, for when another device of the user has it.
func (c *Call) Forget(reason string) { c.eng.finishCall(c.id, reason) }

// participantMedia passes on what somebody in a group call told. It returns false when this is not a
// group call.
func (e *engine) participantMedia(callNode *waBinary.Node, callID string, media ParticipantMedia) bool {
	e.mu.Lock()
	m := e.calls[callID]
	if m == nil || !m.group || m.call == nil {
		e.mu.Unlock()
		return false
	}
	call, self := m.call, m.selfLID
	e.mu.Unlock()
	from := callNode.AttrGetter()
	who := from.OptionalJIDOrEmpty("participant")
	if who.IsEmpty() {
		who = from.OptionalJIDOrEmpty("from")
	}
	who = e.hiddenID(who).ToNonAD()
	if who.Server != types.HiddenUserServer && who.Server != types.DefaultUserServer {
		return true // from the call itself, so it is not known who
	}
	if own, err := types.ParseJID(self); err == nil && own.ToNonAD() == who {
		return true
	}
	media.Participant = who
	call.mu.Lock()
	fn := call.onParticipant
	call.mu.Unlock()
	if fn != nil {
		fn(media)
	}
	return true
}

// participantVideo is participantMedia for a camera.
func (e *engine) participantVideo(callNode, video *waBinary.Node) bool {
	about := video.AttrGetter()
	state, err := strconv.Atoi(about.OptionalString("state"))
	media := ParticipantMedia{}
	if err == nil {
		switch state {
		case signaling.VideoStateEnabled:
			on := true
			media.Video = &on
		case signaling.VideoStateDisabled, signaling.VideoStateStopped:
			off := false
			media.Video = &off
		}
	}
	return e.participantMedia(callNode, about.OptionalString("call-id"), media)
}

// knownGroupOffer handles an offer for a group call that needs no new call: one that is already over,
// or one that is here already, because a call with one person became one with more. It returns false
// for a new call.
func (e *engine) knownGroupOffer(ev *events.CallOffer, update groupCallUpdate) bool {
	about := ev.Data.AttrGetter()
	if about.OptionalString("is_call_ended") == "1" || about.OptionalString("terminate_reason") != "" {
		return true
	}
	m := e.lookup(ev.CallID)
	if m == nil || m.call == nil || m.call.State() == CallPhaseEnded {
		return false
	}
	e.applyGroupUpdate(update)
	return true
}

// noteInvite remembers who is asked to join, because the answer of the server only has the id.
func (e *engine) noteInvite(callID string, node waBinary.Node, target types.JID) {
	id, _ := node.Attrs["id"].(string)
	e.mu.Lock()
	defer e.mu.Unlock()
	if m := e.calls[callID]; m != nil && id != "" {
		if m.invites == nil {
			m.invites = map[string]types.JID{}
		}
		m.invites[id] = target
	}
}

// inviteRefused handles that the server does not let somebody into a call that goes on. An invitation
// looks like the offer of a new call, and an error on that would end the call for everybody.
func (e *engine) inviteRefused(callID string, ack *waBinary.Node) bool {
	id := ack.AttrGetter().OptionalString("id")
	e.mu.Lock()
	m := e.calls[callID]
	if m == nil { // the error does not always say which call it is about
		for _, other := range e.calls {
			if _, ok := other.invites[id]; ok {
				m = other
			}
		}
	}
	if m == nil {
		e.mu.Unlock()
		return false
	}
	target, ok := m.invites[id]
	delete(m.invites, id)
	call := m.call
	e.mu.Unlock()
	if !ok {
		return false
	}
	e.c.log.Warn().Msg("the server refused an invitation; keeping the call")
	if call != nil {
		call.mu.Lock()
		fn := call.onInviteFailed
		call.mu.Unlock()
		if fn != nil {
			fn(target)
		}
	}
	return true
}

// GroupTargets lists the members of a group that a call can ring, without the user.
func (c *Client) GroupTargets(ctx context.Context, group types.JID) ([]string, error) {
	info, err := c.getGroupInfo(ctx, group)
	if err != nil {
		return nil, err
	}
	return remoteGroupCallTargets(info.Participants, c.groupSelfJIDs()), nil
}

// groupOfOffer is the group that an offer is for. The server puts it on the offer or in its roster.
func groupOfOffer(ev *events.CallOffer, update groupCallUpdate) types.JID {
	if !update.GroupJID.IsEmpty() || ev.Data == nil {
		return update.GroupJID
	}
	return ev.Data.AttrGetter().OptionalJIDOrEmpty("group-jid")
}
