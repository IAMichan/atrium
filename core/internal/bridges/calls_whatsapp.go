package bridges

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/purpshell/meowcaller"
	whatsapp "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// waCaller places and takes the WhatsApp calls of one account. The sound and picture go between the
// core and the servers of WhatsApp, so they reach the app as frames.
type waCaller struct {
	m   *Manager
	cli *whatsmeow.Client
	out *meowcaller.Client
}

// hearWhatsAppCalls has to run before the account connects: the call library listens in on the
// connection. When a new version of whatsmeow does not let it, there are no calls on WhatsApp and
// the rest works as always.
func (m *Manager) hearWhatsAppCalls(login *bridgev2.UserLogin, wa *whatsapp.WhatsAppClient) {
	// Its log has numbers of people in it, so it gets none.
	out := meowcaller.NewClient(wa.Client)
	if err := out.HookError(); err != nil {
		m.log.Warn().Err(err).Msg("Calls on WhatsApp are not available")
		return
	}
	w := &waCaller{m: m, cli: wa.Client, out: out}
	out.OnIncomingCall(func(call *meowcaller.Call) {
		l := w.listen(call)
		go w.ring(login, call, l) // the connection waits for this function
	})
	m.callers.Store(AccountID("whatsapp", login.ID), caller(w))
}

func (w *waCaller) ring(login *bridgev2.UserLogin, call *meowcaller.Call, l *waCall) {
	ctx, stop := context.WithTimeout(w.m.ctx, 10*time.Second)
	defer stop()
	who := w.known(ctx, call.Peer())
	keys := make([]networkid.PortalID, len(who))
	for i, jid := range who {
		keys[i] = waid.MakePortalID(jid)
	}
	from, chatOf := waid.MakeUserID(who[0]), who[0]
	if group := call.GroupJID(); !group.IsEmpty() {
		keys, chatOf = []networkid.PortalID{waid.MakePortalID(group)}, group
	}
	info := w.m.whoCalls(ctx, login, "whatsapp", from, keys)
	info.Video = call.IsVideo()
	line := store.NewMessage{SenderID: string(from), SenderName: info.Name}
	if call.IsGroup() {
		info.Group = true
		if name := l.roster.describe([]string{line.SenderID})[line.SenderID].Name; name != "" {
			line.SenderName = name
		}
	} else {
		info.PeerVideo = info.Video
	}
	if chat, err := w.m.store.GetChat(ctx, info.ChatID); err == nil {
		// The connector gives a call this ID too, see handleWACallStart there, so there is one line.
		fake := waid.MakeFakeMessageID(chatOf, who[0], "call-"+call.ID())
		line.ID = MessageIDFromEvent(id.EventID("$" + hashID(chat.RoomID, string(fake), "")))
		w.m.ownCalls.Store(line.ID, true)
	}
	go w.m.keepLine(l.open(info), line)
}

// known gives the names that WhatsApp has for somebody. A chat goes by the hidden ID of the person
// when there is one, and else by the number.
func (w *waCaller) known(ctx context.Context, jid types.JID) []types.JID {
	jid = jid.ToNonAD()
	if jid.Server == types.DefaultUserServer {
		if lid, err := w.cli.Store.LIDs.GetLIDForPN(ctx, jid); err == nil && !lid.IsEmpty() {
			return []types.JID{lid.ToNonAD(), jid}
		}
	} else if pn, err := w.cli.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !pn.IsEmpty() {
		return []types.JID{jid, pn.ToNonAD()}
	}
	return []types.JID{jid}
}

// waMost is how many others WhatsApp lets into one call.
const waMost = 31

func (w *waCaller) groups(portal *bridgev2.Portal) bool {
	jid, err := waid.ParsePortalID(portal.ID)
	meta, _ := portal.Metadata.(*waid.PortalMetadata)
	return err == nil && jid.Server == types.GroupServer && (meta == nil || !meta.CommunityAnnouncementGroup && meta.TopicID == "")
}

func (w *waCaller) place(ctx context.Context, portal *bridgev2.Portal, info model.Call, people []string) (*calls.Call, error) {
	var call *meowcaller.Call
	var err error
	if portal.OtherUserID != "" {
		call, err = w.out.CallWithOptions(ctx, waid.ParseUserID(portal.OtherUserID).String(), meowcaller.CallOptions{Video: info.Video})
	} else {
		call, err = w.placeGroup(ctx, portal, &info, people)
	}
	if errors.Is(err, errTooMany) || errors.Is(err, errNobody) {
		return nil, err
	}
	if err != nil {
		// What the library says can have the number in it.
		w.m.log.Warn().Str("kind", fmt.Sprintf("%T", err)).Msg("A WhatsApp call could not be placed")
		return nil, fmt.Errorf("WhatsApp did not take the call. Try again in a moment")
	}
	info.PeerVideo = info.Video && !info.Group // it says so when that changes
	c := w.listen(call).open(info)
	go w.m.keepLine(c, store.NewMessage{ID: "m" + hashID("call", info.AccountID, call.ID())})
	return c, nil
}

var errNobody = errors.New("There is nobody else in this group to call")

func (w *waCaller) placeGroup(ctx context.Context, portal *bridgev2.Portal, info *model.Call, people []string) (*meowcaller.Call, error) {
	group, err := waid.ParsePortalID(portal.ID)
	if err != nil {
		return nil, err
	}
	var to []string
	for _, id := range people {
		to = append(to, waid.ParseUserID(networkid.UserID(id)).String())
	}
	if len(to) == 0 {
		if to, err = w.out.GroupTargets(ctx, group); err != nil {
			return nil, err
		}
	}
	switch {
	case len(to) > waMost:
		return nil, errTooMany
	case len(to) == 0:
		return nil, errNobody
	case len(to) == 1: // WhatsApp has no group calls with two people
		jid, err := types.ParseJID(to[0])
		if err != nil {
			return nil, err
		}
		id := string(waid.MakeUserID(w.known(ctx, jid)[0]))
		if who := w.describe([]string{id})[id]; who.Name != "" {
			info.Name, info.AvatarURL = who.Name, who.AvatarURL
		}
		return w.out.CallWithOptions(ctx, to[0], meowcaller.CallOptions{Video: info.Video})
	}
	info.Group = true
	return w.out.GroupCallWithOptions(ctx, to, meowcaller.GroupCallOptions{GroupJID: group.String(), Video: info.Video})
}

func (w *waCaller) describe(ids []string) map[string]model.Person {
	ctx, stop := context.WithTimeout(w.m.ctx, 5*time.Second)
	defer stop()
	found, err := w.m.describe(ctx, "whatsapp", ids)
	if err != nil {
		w.m.log.Warn().Err(err).Msg("Could not look up who is in a call")
	}
	return found
}

// listen follows a call, with what this account knows of people.
func (w *waCaller) listen(call *meowcaller.Call) *waCall {
	l := newWACall(w.m, call)
	l.roster.describe = w.describe
	l.own = func(jid types.JID) bool {
		jid = jid.ToNonAD()
		return jid == w.cli.Store.GetLID().ToNonAD() || jid == w.cli.Store.GetJID().ToNonAD()
	}
	call.OnGroupState(func(meowcaller.GroupCallState) { l.group() })
	return l
}

// waCall is one WhatsApp call.
type waCall struct {
	m    *Manager
	call *meowcaller.Call
	mic  micBuffer

	mu    sync.Mutex
	c     *calls.Call // nil until it is known who calls
	ended string      // the reason, when it was over before that
	over  bool

	// The picture of the other person: whether their camera is on, whether they share their screen,
	// and how it has to be turned (in quarters, clockwise). turnedBy says that the picture itself
	// told that, which is better than the message about their camera.
	camera, screen, turnedBy bool
	turn                     int

	// roster has the people of a group call, see calls_whatsapp_group.go. own says who is the user.
	roster *roster
	own    func(jid types.JID) bool
	turns  sync.Mutex // one change of the list at a time
	alone  *time.Timer
}

// newWACall listens at once: a caller can give up before Atrium knows who it was.
func newWACall(m *Manager, call *meowcaller.Call) *waCall {
	l := &waCall{m: m, call: call, camera: call.IsVideo(), roster: newRoster(nil), own: func(types.JID) bool { return false }}
	call.OnEnd(l.closed)
	call.OnPeerAccept(func() { l.with(func(c *calls.Call) { c.Progress(calls.Connecting) }) })
	call.OnReady(func() {
		l.with(func(c *calls.Call) {
			c.Progress(calls.Active)
			c.Update(func(i *model.Call) { i.CanAdd, i.CanRaise = true, i.Group })
		})
	})
	call.OnMuteState(func(muted bool) {
		l.with(func(c *calls.Call) { c.Update(func(i *model.Call) { i.PeerMuted = muted }) })
	})
	call.OnVideoState(l.picture)
	call.OnScreenShare(l.shares)
	call.OnVideoKeyframeRequest(func() { l.with(func(c *calls.Call) { c.PushSignal(map[string]string{"type": "keyframe"}) }) })
	call.Receive(meowcaller.SinkFunc(func(frame []float32) {
		l.with(func(c *calls.Call) { c.Push(calls.Frame{Kind: calls.Audio, Data: toPCM(frame)}) })
	}))
	call.ReceiveVideo(waPicture{l})
	call.OnParticipantMedia(l.told)
	call.OnHandRaise(l.raised)
	call.OnParticipantVideoFrame(l.sees)
	call.OnInviteFailed(func(jid types.JID) { l.refused(string(waid.MakeUserID(jid))) })
	call.Play(&l.mic)
	return l
}

func (l *waCall) open(info model.Call) *calls.Call {
	c := l.m.book.Open(info, func(*calls.Call) calls.Line { return l })
	l.mu.Lock()
	l.c = c
	over, reason := l.over, l.ended
	l.mu.Unlock()
	if over {
		c.Close(l.reason(reason))
	} else if info.Group || l.call.IsGroup() {
		go l.group() // what came in before somebody could be told
	}
	return c
}

func (l *waCall) with(fn func(*calls.Call)) {
	l.mu.Lock()
	c := l.c
	l.mu.Unlock()
	if c != nil {
		fn(c)
	}
}

func (l *waCall) closed(reason string) {
	l.mu.Lock()
	l.over, l.ended = true, reason
	l.mu.Unlock()
	l.with(func(c *calls.Call) { c.Close(l.reason(reason)) })
}

// reason translates why WhatsApp says that a call ended.
func (l *waCall) reason(said string) string {
	ringing := false
	l.with(func(c *calls.Call) { i := c.Info(); ringing = i.State == calls.Ringing && !i.Outgoing })
	return waReason(said, ringing)
}

func waReason(said string, missed bool) string {
	switch {
	case strings.Contains(said, "elsewhere"):
		return calls.Elsewhere
	case said == "media_lost":
		return calls.Lost
	case strings.HasPrefix(said, "server:"), strings.HasSuffix(said, "failed"):
		return calls.Failed
	case strings.Contains(said, "busy"):
		return calls.Busy
	case said == "timeout", missed:
		return calls.NoAnswer
	case strings.Contains(said, "reject"):
		return calls.Declined
	}
	return calls.HungUp
}

// picture follows the camera of the other person. When they turn it on in a voice call, WhatsApp
// asks first whether that is all right. Looking shows nothing of the user, so it always is.
func (l *waCall) picture(s meowcaller.VideoState) {
	if s.Upgrade {
		go func() { _ = l.call.AcceptVideo() }()
	}
	on := l.call.IsReceivingVideo()
	l.mu.Lock()
	l.camera = on
	if !l.turnedBy {
		l.turn = s.Orientation & 3 // clockwise, unlike what the pictures themselves carry
	}
	l.mu.Unlock()
	l.show()
}

// shares follows whether the other person shares their screen. That comes as their picture, also
// when their camera is off.
func (l *waCall) shares(s meowcaller.ScreenShareState) {
	if s.Own {
		return
	}
	if l.call.IsGroup() {
		l.about(s.Participant, func(m *member) { m.screen = s.Active })
		return
	}
	l.mu.Lock()
	l.screen = s.Active
	l.mu.Unlock()
	l.show()
}

func (l *waCall) show() {
	l.mu.Lock()
	on, turn := l.camera || l.screen, l.turn
	l.mu.Unlock()
	l.with(func(c *calls.Call) {
		c.Update(func(i *model.Call) { i.PeerVideo, i.PeerRotation = on, turn*90 })
	})
}

// waPicture takes the pictures of the other person.
type waPicture struct{ l *waCall }

func (p waPicture) WriteVideo(au []byte) error {
	if p.l.call.IsGroup() {
		return nil // see waCall.sees
	}
	p.l.with(func(c *calls.Call) {
		c.Push(calls.Frame{Kind: calls.Video, Key: hasKeyPicture(au), Data: append([]byte(nil), au...)})
	})
	return nil
}

// SetOrientation hears from the pictures themselves how they have to be turned.
func (p waPicture) SetOrientation(quarters int) {
	if p.l.call.IsGroup() {
		return
	}
	p.l.mu.Lock()
	p.l.turn, p.l.turnedBy = quarters&3, true
	p.l.mu.Unlock()
	p.l.show()
}

func (waPicture) Close() error { return nil }

func (l *waCall) Answer(context.Context) error { return l.call.Answer() }

func (l *waCall) End(reason string) {
	// Only a call that rings here can be declined; anything else is hung up.
	ringing := l.call.State() == meowcaller.CallPhaseRinging
	l.with(func(c *calls.Call) { ringing = ringing && !c.Info().Outgoing })
	switch {
	case ringing && reason == calls.NoAnswer:
		// Declining would tell the caller something that the user did not do.
	case ringing:
		_ = l.call.Reject()
	default:
		_ = l.call.Hangup()
	}
}

func (l *waCall) Mute(muted bool) error { return l.call.SetMuted(muted) }

func (l *waCall) Camera(on bool) error {
	// In a voice call the other side has to agree to a picture first.
	if on && !l.call.IsVideo() {
		return l.call.StartVideo()
	}
	return l.call.SetVideoEnabled(on)
}

// Share only says what the picture is: a screen goes over the same line as the camera.
func (l *waCall) Share(on bool) error {
	if on {
		return l.call.StartScreenShare(nil)
	}
	return l.call.StopScreenShare()
}

func (l *waCall) Receive(f calls.Frame) {
	switch f.Kind {
	case calls.Audio:
		l.mic.add(f.Data)
	case calls.Video:
		// Fails while the other side did not agree to a picture yet; then there is nobody to see it.
		_ = l.call.SendVideoWithDuration(f.Data, time.Duration(min(f.Stamp, 1000))*time.Millisecond)
	case calls.Signal: // nothing that WhatsApp needs to know
	}
}

// micBuffer evens out how the sound of the microphone comes in. The call takes 60 ms at a time and
// at a steady pace; the app sends whatever it has as soon as it can.
type micBuffer struct {
	mu      sync.Mutex
	samples []float32
	going   bool
}

const (
	// micStart is what has to wait before it plays, and micMost where the oldest is dropped, so
	// a hiccup of the line does not leave the call behind for good.
	micStart = calls.SampleRate * 12 / 100
	micMost  = calls.SampleRate * 45 / 100
)

func (b *micBuffer) add(pcm []byte) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for i := 0; i+1 < len(pcm); i += 2 {
		b.samples = append(b.samples, float32(int16(binary.LittleEndian.Uint16(pcm[i:])))/32768) //nolint:gosec // the bits of a sample
	}
	if over := len(b.samples) - micMost; over > 0 {
		b.samples = append(b.samples[:0], b.samples[over:]...)
	}
}

// ReadFrame gives nothing while there is not enough yet; the call sends silence then.
func (b *micBuffer) ReadFrame() ([]float32, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	need := micStart
	if b.going {
		need = meowcaller.FrameSamples
	}
	if b.going = len(b.samples) >= need; !b.going {
		return nil, nil
	}
	frame := append([]float32(nil), b.samples[:meowcaller.FrameSamples]...)
	b.samples = append(b.samples[:0], b.samples[meowcaller.FrameSamples:]...)
	return frame, nil
}

// Close is for the call library, which owns what it plays.
func (b *micBuffer) Close() error { return nil }

func toPCM(frame []float32) []byte {
	out := make([]byte, 0, 2*len(frame))
	for _, v := range frame {
		out = binary.LittleEndian.AppendUint16(out, uint16(int16(max(-1, min(1, v))*32767))) //nolint:gosec // the bits of a sample
	}
	return out
}

// hasKeyPicture looks in an H.264 picture for a part that can be shown on its own (IDR).
func hasKeyPicture(au []byte) bool {
	for i := 0; i+3 < len(au); i++ {
		if au[i] == 0 && au[i+1] == 0 && au[i+2] == 1 && au[i+3]&0x1f == 5 {
			return true
		}
	}
	return false
}
