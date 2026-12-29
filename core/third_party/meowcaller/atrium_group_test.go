package meowcaller

import (
	"context"
	"testing"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

var (
	friend = types.JID{User: "333", Server: types.HiddenUserServer}
	group  = types.JID{User: "120363", Server: types.GroupServer}
)

// inGroup is a group call that goes on.
func inGroup(t *testing.T) (*engine, *Call) {
	t.Helper()
	e, call, _ := ringingOut(t)
	e.calls[testCall].group = true
	call.phase = CallPhaseActive
	return e, call
}

func told(from types.JID, action string, attrs waBinary.Attrs) *waBinary.Node {
	attrs["call-id"], attrs["call-creator"] = testCall, me
	return &waBinary.Node{
		Tag: "call", Attrs: waBinary.Attrs{"id": "1", "from": types.NewJID(testCall, "call"), "participant": from},
		Content: []waBinary.Node{{Tag: action, Attrs: attrs}},
	}
}

func TestGroupCallSaysWhoIsMuted(t *testing.T) {
	e, call := inGroup(t)
	var got []ParticipantMedia
	call.OnParticipantMedia(func(m ParticipantMedia) { got = append(got, m) })
	call.OnMuteState(func(bool) { t.Error("this does not say who") })
	e.onCallRaw(told(laptop, "mute_v2", waBinary.Attrs{"mute-state": "1"}))
	e.onCallRaw(told(me, "mute_v2", waBinary.Attrs{"mute-state": "1"}))
	node := told(friend, "video", waBinary.Attrs{"state": "1"})
	if !e.participantVideo(node, &node.GetChildren()[0]) {
		t.Error("not taken")
	}
	if len(got) != 2 || got[0].Participant != phone || !*got[0].Muted || got[0].Video != nil || got[1].Participant != friend || !*got[1].Video {
		t.Error(got)
	}
}

func TestRefusedInviteKeepsTheCall(t *testing.T) {
	e, call := inGroup(t)
	var refused types.JID
	call.OnInviteFailed(func(jid types.JID) { refused = jid })
	e.noteInvite(testCall, waBinary.Node{Attrs: waBinary.Attrs{"id": "7"}}, friend)
	ack := func(id string) *waBinary.Node {
		return &waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{"id": id, "type": "offer", "error": "403"}, Content: []waBinary.Node{{Tag: "error", Attrs: waBinary.Attrs{"call-id": testCall}}}}
	}
	e.onCallAck(ack("7"))
	if refused != friend || call.State() != CallPhaseActive {
		t.Error(refused, call.State())
	}
	e.onCallAck(ack("8")) // the offer of the call itself
	if call.State() != CallPhaseEnded {
		t.Error(call.State())
	}
}

func groupOffer(attrs waBinary.Attrs) *events.CallOffer {
	attrs["call-id"], attrs["call-creator"] = testCall, phone
	return &events.CallOffer{
		BasicCallMeta: types.BasicCallMeta{From: phone, CallCreator: phone, CallID: testCall},
		Data:          &waBinary.Node{Tag: "offer", Attrs: attrs},
	}
}

func TestGroupOfferDoesNotReplaceTheCall(t *testing.T) {
	e, call := inGroup(t)
	update := groupCallUpdate{CallID: testCall, TransactionID: 3, Participants: []groupCallParticipant{{JID: friend, State: "connected"}}}
	if !e.knownGroupOffer(groupOffer(waBinary.Attrs{}), update) || e.calls[testCall].call != call {
		t.Fatal("the call was replaced")
	}
	if s, ok := call.GroupState(); !ok || len(s.Participants) != 1 {
		t.Error(s)
	}
	e.calls = map[string]*engineCall{}
	if e.knownGroupOffer(groupOffer(waBinary.Attrs{}), update) {
		t.Error("a new call")
	}
	if !e.knownGroupOffer(groupOffer(waBinary.Attrs{"is_call_ended": "1"}), update) {
		t.Error("this call is over")
	}
}

func TestGroupOfAnOffer(t *testing.T) {
	if got := groupOfOffer(groupOffer(waBinary.Attrs{"group-jid": group}), groupCallUpdate{}); got != group {
		t.Error(got)
	}
}

func TestGroupTargetsLeaveTheUserOut(t *testing.T) {
	c := &Client{
		getGroupInfo: func(context.Context, types.JID) (*types.GroupInfo, error) {
			return &types.GroupInfo{Participants: []types.GroupParticipant{{JID: me.ToNonAD()}, {JID: phone}, {JID: friend}}}, nil
		},
		ownGroupJIDs: func() []types.JID { return []types.JID{me} },
	}
	if got, err := c.GroupTargets(context.Background(), group); err != nil || len(got) != 2 {
		t.Error(got, err)
	}
}
