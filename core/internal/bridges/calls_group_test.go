package bridges

import (
	"context"
	"encoding/json"
	"slices"
	"sync"
	"testing"
	"time"

	"go.mau.fi/mautrix-telegram/pkg/connector/ids"
	"go.mau.fi/mautrix-telegram/pkg/gotd/tg"
	"go.mau.fi/mautrix-telegram/pkg/gotd/tgerr"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/model"
)

func shownNow(r *roster) map[string]string {
	out := map[string]string{}
	for _, p := range r.people() {
		out[p.Name] = p.State
	}
	return out
}

func TestRoster(t *testing.T) {
	was := askedFor
	t.Cleanup(func() { askedFor = was })
	r := newRoster(func(ids []string) map[string]model.Person {
		out := map[string]model.Person{}
		for _, id := range ids {
			out[id] = model.Person{Name: "name of " + id}
		}
		return out
	})
	r.ask("ann", "bob")
	r.set([]string{"cat"}, map[string]string{"cat": calls.PersonConnected})
	if got := shownNow(r); len(got) != 3 || got["name of ann"] != calls.PersonRinging || got["name of cat"] != calls.PersonConnected {
		t.Fatalf("who was just asked is gone: %v", got)
	}
	if name := r.refuse("bob"); name != "name of bob" || r.state("bob") != "" {
		t.Fatalf("%q %v", name, shownNow(r))
	}
	number, first := r.stream("cat")
	if number == 0 || !first {
		t.Fatal(number, first)
	}
	r.change("cat", func(m *member) { m.camera, m.saw, m.person.Muted = true, true, true })
	if p := r.people()[slices.IndexFunc(r.people(), func(p model.CallPerson) bool { return p.ID == "cat" })]; !p.Video || !p.Muted || p.Stream != number {
		t.Fatalf("%+v", p)
	}
	askedFor = 0
	r.set(nil, nil)
	if !r.left() || r.connected() || len(r.people()) != 0 {
		t.Fatalf("%v", shownNow(r))
	}
	r.set([]string{"cat"}, map[string]string{"cat": calls.PersonConnected})
	if p := r.people()[0]; p.Video || p.Muted || p.Stream != number {
		t.Fatalf("who comes back starts anew, with the same number: %+v", p)
	}
}

func TestWhatsAppPeople(t *testing.T) {
	for said, want := range map[string]string{"connected": calls.PersonConnected, "receipt": calls.PersonRinging, "left": "", "timedout": "", "rejected": "", "": ""} {
		if got := waPersonState(said); got != want {
			t.Errorf("%q became %q", said, got)
		}
	}
}

// fakeRoom is Telegram with one group. Its ID is 7.
type fakeRoom struct {
	*fakeSide
	mu      sync.Mutex
	open    bool
	refuse  error
	people  []tg.GroupCallParticipant
	version int
	did     []string
	joined  *tg.PhoneJoinGroupCallRequest
	edits   []*tg.PhoneEditGroupCallParticipantRequest
	known   []int
}

func (f *fakeRoom) done(what string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.did = append(f.did, what)
	return f.refuse
}

func (f *fakeRoom) all() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.did)
}

func (f *fakeRoom) MessagesGetFullChat(context.Context, int64) (*tg.MessagesChatFull, error) {
	full := &tg.ChatFull{}
	if f.open {
		full.SetCall(&tg.InputGroupCall{ID: 9, AccessHash: 3})
	}
	return &tg.MessagesChatFull{FullChat: full}, nil
}

func (f *fakeRoom) PhoneCreateGroupCall(context.Context, *tg.PhoneCreateGroupCallRequest) (tg.UpdatesClass, error) {
	return &tg.Updates{Updates: []tg.UpdateClass{&tg.UpdateGroupCall{Call: &tg.GroupCall{ID: 9, AccessHash: 3}}}}, f.done("create")
}

func (f *fakeRoom) PhoneGetGroupCall(context.Context, *tg.PhoneGetGroupCallRequest) (*tg.PhoneGroupCall, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return &tg.PhoneGroupCall{Call: &tg.GroupCall{ID: 9, AccessHash: 3, Version: f.version}, Participants: slices.Clone(f.people)}, nil
}

func (f *fakeRoom) PhoneJoinGroupCall(_ context.Context, r *tg.PhoneJoinGroupCallRequest) (tg.UpdatesClass, error) {
	f.mu.Lock()
	f.joined = r
	f.mu.Unlock()
	return &tg.Updates{Updates: []tg.UpdateClass{&tg.UpdateGroupCallConnection{Params: tg.DataJSON{Data: `{"transport":{"ufrag":"srv"}}`}}}}, f.done("join")
}

func (f *fakeRoom) PhoneEditGroupCallParticipant(_ context.Context, r *tg.PhoneEditGroupCallParticipantRequest) (tg.UpdatesClass, error) {
	f.mu.Lock()
	f.edits = append(f.edits, r)
	f.mu.Unlock()
	return &tg.Updates{}, f.done("edit")
}

func (f *fakeRoom) PhoneCheckGroupCall(context.Context, *tg.PhoneCheckGroupCallRequest) ([]int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.known, nil
}

func (f *fakeRoom) PhoneInviteToGroupCall(context.Context, *tg.PhoneInviteToGroupCallRequest) (tg.UpdatesClass, error) {
	return &tg.Updates{}, f.done("invite")
}

func (f *fakeRoom) PhoneLeaveGroupCall(context.Context, *tg.PhoneLeaveGroupCallRequest) (tg.UpdatesClass, error) {
	return &tg.Updates{}, f.done("leave")
}

func (f *fakeRoom) PhoneDiscardGroupCall(context.Context, tg.InputGroupCallClass) (tg.UpdatesClass, error) {
	return &tg.Updates{}, f.done("discard")
}

func roomOf(t *testing.T) (*fakeRoom, *bridgev2.Portal) {
	t.Helper()
	_, ann, _ := twoOnTelegram(t)
	f := &fakeRoom{fakeSide: ann, version: 4, known: []int{-77}}
	ann.t.api = f
	ann.t.hash = func(context.Context, int64) (int64, error) { return 1, nil }
	was := tgStillIn
	tgStillIn = 20 * time.Millisecond
	t.Cleanup(func() { ann.t.m.hangingUp.Wait(); tgStillIn = was })
	return f, &bridgev2.Portal{Portal: &database.Portal{PortalKey: networkid.PortalKey{ID: ids.MakePortalID(ids.PeerTypeChat, 7)}}}
}

const roomApp = "app-one-1"

func (f *fakeRoom) start(t *testing.T, at *bridgev2.Portal, video bool) *calls.Call {
	t.Helper()
	c, err := f.t.placeRoom(t.Context(), at, model.Call{Outgoing: true, Client: roomApp, Video: video})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func say(t *testing.T, c *calls.Call, nr uint32, what any) {
	t.Helper()
	raw, _ := json.Marshal(what)
	if err := c.Send(roomApp, []calls.Frame{{Kind: calls.Signal, Stamp: nr, Data: raw}}); err != nil {
		t.Fatal(err)
	}
}

// signals collects what the core tells the app until there is one of a kind.
func signals(t *testing.T, c *calls.Call, acked *uint32, kind string) json.RawMessage {
	t.Helper()
	ctx, stop := context.WithTimeout(t.Context(), 10*time.Second)
	defer stop()
	for {
		raw, err := c.Pull(ctx, roomApp, *acked)
		if err != nil || len(raw) == 0 {
			t.Fatalf("no signal %q: %v", kind, err)
		}
		frames, _ := calls.ParseFrames(raw)
		for _, f := range frames {
			if f.Kind != calls.Signal || f.Stamp <= *acked {
				continue
			}
			*acked = f.Stamp
			var in struct{ Type string }
			if _ = json.Unmarshal(f.Data, &in); in.Type == kind {
				return f.Data
			}
		}
	}
}

func somebody(id int64, source int) tg.GroupCallParticipant {
	return tg.GroupCallParticipant{Peer: &tg.PeerUser{UserID: id}, Source: source}
}

func withVideo(p tg.GroupCallParticipant) tg.GroupCallParticipant {
	p.SetVideo(tg.GroupCallParticipantVideo{Endpoint: "e1", SourceGroups: []tg.GroupCallParticipantVideoSourceGroup{{Semantics: "SIM", Sources: []int{-5, 6}}}})
	return p
}

func TestTelegramRoom(t *testing.T) {
	f, at := roomOf(t)
	f.open = true
	f.people = []tg.GroupCallParticipant{withVideo(somebody(2, -3))}
	c := f.start(t, at, true)
	var acked uint32
	signals(t, c, &acked, "room")
	var got struct{ People []tgStreams }
	_ = json.Unmarshal(signals(t, c, &acked, "people"), &got)
	if len(got.People) != 1 || got.People[0].Audio[0] != 4294967293 || got.People[0].Video == nil || got.People[0].Video.Groups[0].Sources[0] != 4294967291 {
		t.Fatalf("%+v", got)
	}
	say(t, c, 1, map[string]any{"type": "join", "params": map[string]any{"ssrc": -77, "ufrag": "me"}})
	signals(t, c, &acked, "joined")
	f.mu.Lock()
	if f.joined.Muted || f.joined.VideoStopped || !json.Valid([]byte(f.joined.Params.Data)) {
		t.Errorf("%+v", f.joined)
	}
	f.mu.Unlock()
	say(t, c, 2, map[string]any{"type": "connected"})
	soon(t, "the call", func() bool { i := c.Info(); return i.State == calls.Active && i.CanAdd && i.AddMembersOnly && i.Group })
	if p := c.Info().People; len(p) != 1 || !p[0].Video || p[0].State != calls.PersonConnected || p[0].Stream != got.People[0].Stream {
		t.Fatalf("%+v", p)
	}

	news := func(version int, people ...tg.GroupCallParticipant) {
		f.t.do(func() {
			f.t.inRoom(&tg.UpdateGroupCallParticipants{Call: &tg.InputGroupCall{ID: 9}, Version: version, Participants: people})
		})
	}
	muted := somebody(3, 8)
	muted.Muted = true
	news(5, muted)
	soon(t, "a third person", func() bool { p := c.Info().People; return len(p) == 2 && p[1].Muted && !p[1].Video })
	gone := somebody(2, -3)
	gone.Left = true
	news(6, gone)
	soon(t, "somebody to leave", func() bool { p := c.Info().People; return len(p) == 1 && p[0].Muted })
	news(5, somebody(2, -3)) // old news
	f.mu.Lock()
	f.version, f.people = 12, []tg.GroupCallParticipant{somebody(2, -3), somebody(4, 11)}
	f.mu.Unlock()
	news(12, somebody(4, 11)) // some news got lost, so everything is asked again
	soon(t, "the new list", func() bool {
		p := c.Info().People
		return len(p) == 2 && !slices.ContainsFunc(p, func(x model.CallPerson) bool { return x.Muted })
	})

	yes := true
	no := false
	if err := c.Set(roomApp, &yes, &no, nil); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	mute, _ := f.edits[0].GetMuted()
	stopped, _ := f.edits[len(f.edits)-1].GetVideoStopped()
	f.mu.Unlock()
	if !mute || !stopped {
		t.Error("Telegram did not hear about the microphone and the camera")
	}
	if err := c.Add(t.Context(), roomApp, []string{"5"}); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	f.refuse = &tgerr.Error{Type: "USER_NOT_PARTICIPANT"}
	f.mu.Unlock()
	if err := c.Add(t.Context(), roomApp, []string{"5"}); err == nil || err.Error() != "On Telegram you can only ask people of this group to join its call" {
		t.Fatal(err)
	}
	f.mu.Lock()
	f.refuse = nil
	f.mu.Unlock()

	silenced := somebody(1, -77)
	silenced.Self, silenced.Muted = true, true
	news(13, silenced)
	soon(t, "the admin to turn the microphone off", func() bool { return c.Info().Silenced })
	if err := c.Set(roomApp, &no, nil, nil); err == nil {
		t.Error("the microphone went on against the will of an admin")
	}

	f.mu.Lock()
	f.known = nil
	f.mu.Unlock()
	signals(t, c, &acked, "room") // Telegram forgot the user, so the app connects again
	c.HangUp(calls.HungUp)
	if slices.Contains(f.all(), "create") || slices.Contains(f.all(), "discard") {
		t.Fatalf("the room of others was touched: %v", f.all())
	}
}

func TestTelegramRoomOfTheUser(t *testing.T) {
	f, at := roomOf(t)
	c := f.start(t, at, false)
	say(t, c, 1, map[string]any{"type": "join", "params": map[string]any{"ssrc": -77}})
	var acked uint32
	signals(t, c, &acked, "joined")
	c.HangUp(calls.HungUp)
	soon(t, "the empty room to close", func() bool { return slices.Equal(f.all(), []string{"create", "join", "discard"}) })
}

func TestTelegramRoomRefused(t *testing.T) {
	f, at := roomOf(t)
	f.refuse = &tgerr.Error{Type: "CHAT_ADMIN_REQUIRED"}
	if _, err := f.t.placeRoom(t.Context(), at, model.Call{}); err == nil || err.Error() != "There is no call going on in this group, and on Telegram only an admin can start one" {
		t.Fatal(err)
	}
	if len(f.book.List()) != 0 {
		t.Error("there is a call anyway")
	}
}

func TestTelegramRoomEnds(t *testing.T) {
	for name, tell := range map[string]func(*tgCaller){
		calls.HungUp: func(c *tgCaller) { c.changedRoom(&tg.GroupCallDiscarded{ID: 9}) },
		calls.Elsewhere: func(c *tgCaller) {
			other := somebody(1, 55)
			other.Self, other.JustJoined = true, true
			c.inRoom(&tg.UpdateGroupCallParticipants{Call: &tg.InputGroupCall{ID: 9}, Version: 5, Participants: []tg.GroupCallParticipant{other}})
		},
	} {
		f, at := roomOf(t)
		c := f.start(t, at, false)
		say(t, c, 1, map[string]any{"type": "join", "params": map[string]any{"ssrc": -77}})
		var acked uint32
		signals(t, c, &acked, "joined")
		f.t.do(func() { tell(f.t) })
		soon(t, name, func() bool { return c.Info().Reason == name })
	}
}

func TestTelegramGroupsThatHaveCalls(t *testing.T) {
	f, at := roomOf(t)
	if !f.t.groups(at) {
		t.Error("a small group cannot be called")
	}
	channel := &bridgev2.Portal{Portal: &database.Portal{PortalKey: networkid.PortalKey{ID: ids.MakePortalID(ids.PeerTypeChannel, 7)}}}
	if f.t.groups(channel) {
		t.Error("a channel can be called")
	}
}
