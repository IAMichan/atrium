package bridges

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	telegram "go.mau.fi/mautrix-telegram/pkg/connector"
	"go.mau.fi/mautrix-telegram/pkg/connector/ids"
	"go.mau.fi/mautrix-telegram/pkg/gotd/tg"
	"go.mau.fi/mautrix-telegram/pkg/gotd/tgerr"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/model"
)

// The call of a Telegram group is a room (Telegram calls it a video chat) that stays open until
// somebody closes it. The app makes one connection, to a server of Telegram that passes on what
// everybody sends. The core joins, and tells the app whose streams there are.

// tgRoomAPI is what the calls of groups need of Telegram.
type tgRoomAPI interface {
	MessagesGetFullChat(ctx context.Context, chat int64) (*tg.MessagesChatFull, error)
	ChannelsGetFullChannel(ctx context.Context, channel tg.InputChannelClass) (*tg.MessagesChatFull, error)
	PhoneCreateGroupCall(ctx context.Context, r *tg.PhoneCreateGroupCallRequest) (tg.UpdatesClass, error)
	PhoneGetGroupCall(ctx context.Context, r *tg.PhoneGetGroupCallRequest) (*tg.PhoneGroupCall, error)
	PhoneJoinGroupCall(ctx context.Context, r *tg.PhoneJoinGroupCallRequest) (tg.UpdatesClass, error)
	PhoneEditGroupCallParticipant(ctx context.Context, r *tg.PhoneEditGroupCallParticipantRequest) (tg.UpdatesClass, error)
	PhoneCheckGroupCall(ctx context.Context, r *tg.PhoneCheckGroupCallRequest) ([]int, error)
	PhoneInviteToGroupCall(ctx context.Context, r *tg.PhoneInviteToGroupCallRequest) (tg.UpdatesClass, error)
	PhoneLeaveGroupCall(ctx context.Context, r *tg.PhoneLeaveGroupCallRequest) (tg.UpdatesClass, error)
	PhoneDiscardGroupCall(ctx context.Context, call tg.InputGroupCallClass) (tg.UpdatesClass, error)
}

// tgStillIn is how often Atrium asks whether it is still in the room. Telegram takes who does not ask
// out of it. A variable, so tests can be fast.
var tgStillIn = 10 * time.Second

// tgShown is how many people of a room are shown and heard. There can be thousands, who only listen.
const tgShown = 100

func (t *tgCaller) groups(portal *bridgev2.Portal) bool {
	kind, _, topic, err := ids.ParsePortalID(portal.ID)
	if err != nil || topic != 0 {
		return false
	}
	meta, _ := portal.Metadata.(*telegram.PortalMetadata)
	return kind == ids.PeerTypeChat || kind == ids.PeerTypeChannel && meta != nil && meta.IsSuperGroup
}

// tgRoom is the user in the call of a group.
type tgRoom struct {
	t       *tgCaller
	c       *calls.Call
	call    tg.InputGroupCall
	created bool // by the user, just now
	roster  *roster

	// Only the jobs of the caller use these.
	version int
	media   map[string]tgStreams

	mu       sync.Mutex
	source   int // the number of the own sound, 0 before the user is in
	muted    bool
	silenced bool
	camera   bool
	screen   bool
	joining  sync.Mutex // one join at a time
}

// tgStreams is what somebody in a room sends, for the app.
type tgStreams struct {
	Stream uint32 `json:"stream"`
	// Audio has the numbers of their sound: of the microphone, and of a screen that has sound.
	Audio []uint32 `json:"audio"`
	Video *tgVideo `json:"video,omitempty"`
}

type tgVideo struct {
	Endpoint string    `json:"endpoint"`
	Groups   []tgGroup `json:"groups"`
}

type tgGroup struct {
	Semantics string   `json:"semantics"`
	Sources   []uint32 `json:"sources"`
}

func (t *tgCaller) placeRoom(ctx context.Context, portal *bridgev2.Portal, info model.Call) (*calls.Call, error) {
	kind, id, _, err := ids.ParsePortalID(portal.ID)
	if err != nil {
		return nil, err
	}
	ctx, stop := context.WithTimeout(ctx, 3*tgWait)
	defer stop()
	var peer tg.InputPeerClass = &tg.InputPeerChat{ChatID: id}
	var full *tg.MessagesChatFull
	if kind == ids.PeerTypeChannel {
		hash, err := t.channelHash(ctx, id)
		if err != nil {
			return nil, fmt.Errorf("look this group up: %w", err)
		}
		peer = &tg.InputPeerChannel{ChannelID: id, AccessHash: hash}
		full, err = t.api.ChannelsGetFullChannel(ctx, &tg.InputChannel{ChannelID: id, AccessHash: hash})
		if err != nil {
			return nil, tgRoomError(err)
		}
	} else if full, err = t.api.MessagesGetFullChat(ctx, id); err != nil {
		return nil, tgRoomError(err)
	}
	room := &tgRoom{t: t, media: map[string]tgStreams{}, roster: newRoster(t.describe), camera: info.Video}
	if with, ok := full.FullChat.(interface {
		GetCall() (tg.InputGroupCallClass, bool)
	}); ok {
		at, _ := with.GetCall()
		if call, ok := at.(*tg.InputGroupCall); ok {
			room.call = *call
		}
	}
	if room.call.ID == 0 {
		if err = room.create(ctx, peer); err != nil {
			return nil, err
		}
	}
	return room.enter(ctx, info)
}

// tgRoomError says in words why there is no call in a group.
func tgRoomError(err error) error {
	switch {
	case tgerr.Is(err, "CHAT_ADMIN_REQUIRED", "CHAT_WRITE_FORBIDDEN"):
		return errors.New("There is no call going on in this group, and on Telegram only an admin can start one")
	case tgerr.Is(err, "GROUPCALL_FORBIDDEN", "GROUPCALL_INVALID", "GROUPCALL_ALREADY_DISCARDED"):
		return errors.New("This call is over")
	case tgerr.Is(err, "CHANNEL_PRIVATE", "CHAT_ID_INVALID", "PEER_ID_INVALID"):
		return errors.New("You are not in this group any more")
	case tgerr.Is(err, "USER_PRIVACY_RESTRICTED", "USER_NOT_PARTICIPANT", "USER_NOT_MUTUAL_CONTACT", "USER_ALREADY_PARTICIPANT", "USER_BANNED_IN_CHANNEL"):
		return errors.New("On Telegram you can only ask people of this group to join its call")
	}
	return err
}

func (r *tgRoom) create(ctx context.Context, peer tg.InputPeerClass) error {
	var random [4]byte
	_, _ = rand.Read(random[:])
	news, err := r.t.api.PhoneCreateGroupCall(ctx, &tg.PhoneCreateGroupCallRequest{Peer: peer, RandomID: int(binary.LittleEndian.Uint32(random[:]) >> 1)})
	if err != nil {
		return tgRoomError(err)
	}
	for _, u := range updatesIn(news) {
		if made, ok := u.(*tg.UpdateGroupCall); ok {
			if call, ok := made.Call.(*tg.GroupCall); ok {
				r.call, r.created = tg.InputGroupCall{ID: call.ID, AccessHash: call.AccessHash}, true
			}
		}
	}
	if r.call.ID == 0 {
		return errors.New("Telegram did not start the call. Try again in a moment")
	}
	r.t.tellNews(news) // the line in the chat about it
	return nil
}

func updatesIn(news tg.UpdatesClass) []tg.UpdateClass {
	switch u := news.(type) {
	case *tg.Updates:
		return u.Updates
	case *tg.UpdatesCombined:
		return u.Updates
	case *tg.UpdateShort:
		return []tg.UpdateClass{u.Update}
	}
	return nil
}

// tellNews lets the connector handle what is in an answer of Telegram.
func (t *tgCaller) tellNews(news tg.UpdatesClass) {
	if t.news == nil || news == nil {
		return
	}
	t.m.hangingUp.Add(1)
	go func() {
		defer t.m.hangingUp.Done()
		ctx, stop := context.WithTimeout(t.m.ctx, tgWait)
		defer stop()
		_ = t.news(ctx, news)
	}()
}

// enter opens the call here. The app then makes its side of the connection, see join.
func (r *tgRoom) enter(ctx context.Context, info model.Call) (*calls.Call, error) {
	got, err := r.t.api.PhoneGetGroupCall(ctx, &tg.PhoneGetGroupCallRequest{Call: &r.call, Limit: tgShown})
	if err != nil {
		return nil, tgRoomError(err)
	}
	call, ok := got.Call.(*tg.GroupCall)
	switch {
	case !ok:
		return nil, errors.New("This call is over")
	case call.RtmpStream:
		return nil, errors.New("This group shows a live stream, and Atrium cannot join that")
	}
	info.Media, info.Group, info.AddMembersOnly = calls.MediaWebRTC, true, true
	r.t.m.book.Open(info, func(c *calls.Call) calls.Line { r.c = c; return r })
	r.c.Progress(calls.Connecting)
	// Before who is in it, which a job tells: that order is then always the same.
	r.c.PushSignal(map[string]string{"type": "room"})
	r.t.do(func() {
		r.t.rooms[r.call.ID] = r
		r.version = call.Version
		r.take(got.Participants, true)
	})
	go r.stay(tgStillIn)
	return r.c, nil
}

// join takes the side of the app of the connection to Telegram, and gives it that of the server.
func (r *tgRoom) join(params json.RawMessage) {
	r.joining.Lock()
	defer r.joining.Unlock()
	var own struct {
		SSRC int32 `json:"ssrc"`
	}
	if json.Unmarshal(params, &own) != nil || own.SSRC == 0 {
		r.fail(errors.New("the app did not say how to reach it"))
		return
	}
	ctx, stop := context.WithTimeout(r.t.m.ctx, tgWait)
	defer stop()
	r.mu.Lock()
	muted, video := r.muted, r.camera || r.screen
	r.source = int(own.SSRC)
	r.mu.Unlock()
	news, err := r.t.api.PhoneJoinGroupCall(ctx, &tg.PhoneJoinGroupCallRequest{
		Muted: muted, VideoStopped: !video, Call: &r.call, JoinAs: &tg.InputPeerSelf{}, Params: tg.DataJSON{Data: string(params)},
	})
	if err != nil {
		if tgerr.Is(err, "GROUPCALL_SSRC_DUPLICATE_MUCH") {
			r.again()
			return
		}
		r.fail(err)
		return
	}
	if r.over() { // hung up meanwhile
		r.leave()
		return
	}
	for _, u := range updatesIn(news) {
		if at, ok := u.(*tg.UpdateGroupCallConnection); ok && !at.Presentation && json.Valid([]byte(at.Params.Data)) {
			r.c.PushSignal(map[string]any{"type": "joined", "params": json.RawMessage(at.Params.Data)})
		}
	}
	r.t.tellNews(news)
}

func (r *tgRoom) over() bool {
	select {
	case <-r.c.Done():
		return true
	default:
		return false
	}
}

func (r *tgRoom) fail(err error) {
	r.t.m.log.Warn().Err(err).Msg("A Telegram group call failed")
	r.c.HangUp(calls.Failed)
}

// again asks the app for a new connection, because Telegram does not know the old one any more.
func (r *tgRoom) again() {
	r.mu.Lock()
	r.source = 0
	r.mu.Unlock()
	r.c.PushSignal(map[string]string{"type": "room"})
}

// stay tells Telegram that the user is still there.
func (r *tgRoom) stay(every time.Duration) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for {
		select {
		case <-r.c.Done():
			return
		case <-r.t.ctx.Done():
			r.c.HangUp(calls.Lost)
			return
		case <-tick.C:
		}
		if r.c.Info().State != calls.Active {
			continue
		}
		r.mu.Lock()
		source := r.source
		r.mu.Unlock()
		if source == 0 {
			continue
		}
		ctx, stop := context.WithTimeout(r.t.m.ctx, tgWait)
		known, err := r.t.api.PhoneCheckGroupCall(ctx, &tg.PhoneCheckGroupCallRequest{Call: &r.call, Sources: []int{source}})
		stop()
		switch {
		case tgerr.Is(err, "GROUPCALL_JOIN_MISSING"), err == nil && !slices.Contains(known, source):
			r.again()
		case tgerr.Is(err, "GROUPCALL_FORBIDDEN", "GROUPCALL_INVALID"):
			r.c.Close(calls.HungUp)
			return
		}
	}
}

// changedRoom hears what Telegram tells about a room itself. It runs as a job.
func (t *tgCaller) changedRoom(call tg.GroupCallClass) {
	if gone, ok := call.(*tg.GroupCallDiscarded); ok {
		if r := t.rooms[gone.ID]; r != nil {
			delete(t.rooms, gone.ID)
			r.c.Close(calls.HungUp)
		}
	}
}

// inRoom hears who came, left or changed something. It runs as a job.
func (t *tgCaller) inRoom(u *tg.UpdateGroupCallParticipants) {
	call, ok := u.Call.(*tg.InputGroupCall)
	if !ok {
		return
	}
	r := t.rooms[call.ID]
	if r == nil {
		return
	}
	switch {
	case u.Version < r.version:
		return // older than what is known
	case u.Version > r.version+1:
		ctx, stop := context.WithTimeout(t.m.ctx, tgWait)
		defer stop()
		got, err := t.api.PhoneGetGroupCall(ctx, &tg.PhoneGetGroupCallRequest{Call: &r.call, Limit: tgShown})
		if err != nil {
			break // better a part than nothing
		}
		if now, ok := got.Call.(*tg.GroupCall); ok {
			r.version = now.Version
			r.take(got.Participants, true)
			return
		}
	}
	r.version = u.Version
	r.take(u.Participants, false)
}

// take works through people in the room. all says that these are everybody.
func (r *tgRoom) take(people []tg.GroupCallParticipant, all bool) {
	was := map[string]tgStreams{}
	if !all {
		for id, s := range r.media {
			was[id] = s
		}
	}
	for _, p := range people {
		id := tgPersonID(p.Peer)
		if p.Self || id == string(ids.MakeUserID(r.t.self)) {
			if r.self(p) {
				return
			}
			continue
		}
		if id == "" {
			continue
		}
		if p.Left {
			delete(was, id)
			continue
		}
		if _, known := was[id]; !known && len(was) >= tgShown {
			continue
		}
		s := tgStreams{Audio: []uint32{ssrc(p.Source)}}
		var shown *tg.GroupCallParticipantVideo
		if v, ok := p.GetVideo(); ok && !v.Paused {
			shown = &v
		}
		if v, ok := p.GetPresentation(); ok { // a screen matters more than a face
			if !v.Paused {
				shown = &v
			}
			if sound, ok := v.GetAudioSource(); ok {
				s.Audio = append(s.Audio, ssrc(sound))
			}
		}
		if shown != nil {
			s.Video = &tgVideo{Endpoint: shown.Endpoint, Groups: []tgGroup{}}
			for _, g := range shown.SourceGroups {
				group := tgGroup{Semantics: g.Semantics}
				for _, source := range g.Sources {
					group.Sources = append(group.Sources, ssrc(source))
				}
				s.Video.Groups = append(s.Video.Groups, group)
			}
		}
		r.roster.change(id, func(m *member) {
			m.camera, m.saw = s.Video != nil, true
			m.person.Muted = p.Muted
			s.Stream = m.person.Stream
		})
		was[id] = s
	}
	r.media = was
	r.show()
}

// show gives the app who there is and what they send.
func (r *tgRoom) show() {
	order := make([]string, 0, len(r.media))
	for id := range r.media {
		order = append(order, id)
	}
	slices.SortFunc(order, func(a, b string) int { return int(r.media[a].Stream) - int(r.media[b].Stream) })
	state, streams := map[string]string{}, make([]tgStreams, 0, len(order))
	for _, id := range order {
		state[id] = calls.PersonConnected
		streams = append(streams, r.media[id])
	}
	r.roster.set(order, state)
	people := r.roster.people()
	r.mu.Lock()
	silenced := r.silenced
	r.mu.Unlock()
	r.c.Update(func(i *model.Call) { i.People, i.Silenced = people, silenced })
	r.c.PushSignal(map[string]any{"type": "people", "people": streams})
}

// self hears about the user in the room. It returns true when the call is over here.
func (r *tgRoom) self(p tg.GroupCallParticipant) bool {
	r.mu.Lock()
	source := r.source
	r.mu.Unlock()
	if source == 0 {
		return false // not in yet, so this is about an earlier time or another device
	}
	if p.Left {
		if p.Source != source {
			return false
		}
		delete(r.t.rooms, r.call.ID)
		r.c.Close(calls.HungUp) // an admin took the user out
		return true
	}
	if p.Source != source {
		if p.JustJoined { // with another device: Telegram lets somebody in only once
			delete(r.t.rooms, r.call.ID)
			r.c.Close(calls.Elsewhere)
			return true
		}
		return false
	}
	r.mu.Lock()
	r.silenced = p.Muted && !p.CanSelfUnmute
	r.mu.Unlock()
	return false
}

// ssrc is the number of a stream as the app needs it: Telegram has them as signed numbers.
func ssrc(source int) uint32 { return uint32(int32(source)) } //nolint:gosec // the same bits

func tgPersonID(peer tg.PeerClass) string {
	switch p := peer.(type) {
	case *tg.PeerUser:
		return string(ids.MakeUserID(p.UserID))
	case *tg.PeerChannel:
		return string(ids.MakeChannelUserID(p.ChannelID))
	}
	return ""
}

// Answer is never needed: a room does not ring.
func (r *tgRoom) Answer(context.Context) error { return nil }

func (r *tgRoom) edit(set func(*tg.PhoneEditGroupCallParticipantRequest)) error {
	r.mu.Lock()
	in := r.source != 0
	r.mu.Unlock()
	if !in {
		return nil // join tells it
	}
	ctx, stop := context.WithTimeout(r.t.m.ctx, tgWait)
	defer stop()
	req := &tg.PhoneEditGroupCallParticipantRequest{Call: &r.call, Participant: &tg.InputPeerSelf{}}
	set(req)
	news, err := r.t.api.PhoneEditGroupCallParticipant(ctx, req)
	if err != nil {
		return err
	}
	r.t.tellNews(news)
	return nil
}

func (r *tgRoom) Mute(muted bool) error {
	r.mu.Lock()
	r.muted = muted
	silenced := r.silenced
	r.mu.Unlock()
	if silenced && !muted {
		return errors.New("An admin of the group turned off your microphone")
	}
	return r.edit(func(e *tg.PhoneEditGroupCallParticipantRequest) { e.SetMuted(muted) })
}

func (r *tgRoom) Camera(on bool) error {
	r.mu.Lock()
	r.camera = on
	r.mu.Unlock()
	return r.picture()
}

// Share needs nothing of its own: a screen goes over the same line as the camera.
func (r *tgRoom) Share(on bool) error {
	r.mu.Lock()
	r.screen = on
	r.mu.Unlock()
	return r.picture()
}

func (r *tgRoom) picture() error {
	r.mu.Lock()
	on := r.camera || r.screen
	r.mu.Unlock()
	return r.edit(func(e *tg.PhoneEditGroupCallParticipantRequest) { e.SetVideoStopped(!on) })
}

func (r *tgRoom) Receive(f calls.Frame) {
	if f.Kind != calls.Signal {
		return
	}
	var in struct {
		Type   string          `json:"type"`
		Params json.RawMessage `json:"params"`
	}
	if json.Unmarshal(f.Data, &in) != nil {
		return
	}
	switch in.Type {
	case "join":
		r.join(in.Params)
	case "connected":
		r.c.Progress(calls.Active)
		r.c.Update(func(i *model.Call) { i.CanAdd = true })
	case "lost":
		r.c.HangUp(calls.Lost)
	}
}

// Add asks members of the group to join. They get a message, and their phone does not ring.
func (r *tgRoom) Add(ctx context.Context, people []string) error {
	ctx, stop := context.WithTimeout(ctx, tgWait)
	defer stop()
	var users []tg.InputUserClass
	for _, id := range people {
		kind, user, err := ids.ParseUserID(networkid.UserID(id))
		if err != nil || kind != ids.PeerTypeUser {
			return errors.New("This person cannot be asked to join")
		}
		hash, err := r.t.hash(ctx, user)
		if err != nil {
			return fmt.Errorf("look this person up: %w", err)
		}
		users = append(users, &tg.InputUser{UserID: user, AccessHash: hash})
	}
	news, err := r.t.api.PhoneInviteToGroupCall(ctx, &tg.PhoneInviteToGroupCallRequest{Call: &r.call, Users: users})
	if err != nil {
		return tgRoomError(err)
	}
	r.t.tellNews(news)
	return nil
}

func (r *tgRoom) End(string) {
	r.t.m.hangingUp.Add(1)
	go func() {
		defer r.t.m.hangingUp.Done()
		r.leave()
	}()
	go r.t.do(func() { delete(r.t.rooms, r.call.ID) })
}

// leave takes the user out of the room. One that the user opened and where nobody is closes with that.
func (r *tgRoom) leave() {
	ctx, stop := context.WithTimeout(r.t.m.ctx, tgWait)
	defer stop()
	r.mu.Lock()
	source := r.source
	r.source = 0
	r.mu.Unlock()
	var news tg.UpdatesClass
	var err error
	switch {
	case r.created && !r.roster.connected():
		news, err = r.t.api.PhoneDiscardGroupCall(ctx, &r.call)
	case source != 0:
		news, err = r.t.api.PhoneLeaveGroupCall(ctx, &tg.PhoneLeaveGroupCallRequest{Call: &r.call, Source: source})
	}
	if err != nil {
		r.t.m.log.Debug().Err(err).Msg("Telegram did not hear that the user left a group call")
		return
	}
	r.t.tellNews(news)
}

func (t *tgCaller) describe(people []string) map[string]model.Person {
	ctx, stop := context.WithTimeout(t.m.ctx, 5*time.Second)
	defer stop()
	found, err := t.m.describe(ctx, "telegram", people)
	if err != nil {
		t.m.log.Warn().Err(err).Msg("Could not look up who is in a call")
	}
	return found
}
