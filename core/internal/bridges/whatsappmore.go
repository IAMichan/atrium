package bridges

import (
	"context"
	"crypto/rand"
	"errors"
	"strconv"
	"time"

	"github.com/purpshell/meowcaller"
	telegram "go.mau.fi/mautrix-telegram/pkg/connector"
	whatsapp "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/msgconv"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// This file has what WhatsApp can and the bridge library has no words for: pinned messages, events,
// tags of members, permissions of a group, links to a call and the privacy settings of the account.

// pinUsual is how long a pin stays when the message about it does not say so. It is what the app of
// WhatsApp suggests.
const pinUsual = 7 * 24 * time.Hour

var errNotInChat = errors.New("this is not possible in this chat")

// waChat says whether messages can be pinned in a chat and whether it can have events: in every one
// with people, so not in a channel or among the updates.
func (mx *localMX) waChat(ul *bridgev2.UserLogin, portal *bridgev2.Portal) (pin, events bool) {
	if wa, ok := ul.Client.(*whatsapp.WhatsAppClient); !ok || wa.Client == nil {
		return false, false
	}
	jid, err := waid.ParsePortalID(portal.ID)
	ok := err == nil && withPeople(jid)
	return ok, ok
}

func withPeople(jid types.JID) bool {
	return jid.Server == types.GroupServer || jid.Server == types.DefaultUserServer || jid.Server == types.HiddenUserServer
}

// whatsAppChat is whatsAppIn for every chat with people, not only groups.
func (m *Manager) whatsAppChat(ctx context.Context, chat *model.Chat) (*netBridge, *whatsmeow.Client, types.JID, error) {
	nb, ul, err := m.connectedLogin(ctx, chat.AccountID)
	if err != nil {
		return nil, nil, types.EmptyJID, err
	}
	wa, ok := ul.Client.(*whatsapp.WhatsAppClient)
	if !ok || wa.Client == nil {
		return nil, nil, types.EmptyJID, errNotInChat
	}
	portal, err := nb.br.GetPortalByMXID(ctx, id.RoomID(chat.RoomID))
	if err != nil {
		return nil, nil, types.EmptyJID, err
	}
	if portal == nil {
		return nil, nil, types.EmptyJID, errors.New("this chat is gone")
	}
	jid, err := waid.ParsePortalID(portal.ID)
	if err == nil && !withPeople(jid) {
		err = errNotInChat
	}
	return nb, wa.Client, jid, err
}

// sendRaw sends something that the connector cannot send, and then hands it to the connector as if it
// came from the phone, so that it gets its place in the chat and its answers find it.
func sendRaw(ctx context.Context, cli *whatsmeow.Client, to types.JID, msg *waE2E.Message, extra ...whatsmeow.SendRequestExtra) error {
	resp, err := cli.SendMessage(ctx, to, msg, extra...)
	if err != nil {
		return adminError(err)
	}
	chat, sender := resp.Chat, resp.Sender
	if chat.IsEmpty() {
		chat = to
	}
	if sender.IsEmpty() {
		sender = cli.Store.GetJID()
	}
	evt := &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender.ToNonAD(), IsFromMe: true, IsGroup: chat.Server == types.GroupServer},
			ID:            resp.ID, Timestamp: resp.Timestamp,
		},
		RawMessage: msg,
	}
	cli.DangerousInternals().DispatchEvent(evt.UnwrapRaw())
	return nil
}

// --- pinned messages ----------------------------------------------------------------

// PinMessage pins a message for everyone in the chat, for so long. With 0 it is not pinned any more.
func (m *Manager) PinMessage(ctx context.Context, chat *model.Chat, msg *model.Message, stay time.Duration) error {
	nb, cli, jid, err := m.whatsAppChat(ctx, chat)
	if err != nil {
		return err
	}
	part, err := nb.br.DB.Message.GetPartByMXID(ctx, EventIDFromMessage(msg.ID))
	if err != nil {
		return err
	}
	if part == nil {
		return store.ErrNotFound
	}
	target, err := waid.ParseMessageID(part.ID)
	if err != nil {
		return errors.New("this message cannot be pinned")
	}
	kind := waE2E.PinInChatMessage_PIN_FOR_ALL
	if stay <= 0 {
		kind = waE2E.PinInChatMessage_UNPIN_FOR_ALL
	}
	out := &waE2E.Message{PinInChatMessage: &waE2E.PinInChatMessage{
		Key: cli.BuildMessageKey(target.Chat, target.Sender, target.ID), Type: &kind,
		SenderTimestampMS: proto.Int64(time.Now().UnixMilli()),
	}}
	if stay > 0 {
		out.MessageContextInfo = &waE2E.MessageContextInfo{MessageAddOnDurationInSecs: proto.Uint32(uint32(stay.Seconds()))}
	}
	return sendRaw(ctx, cli, jid, out)
}

// pinnedBy handles the line in a chat that says that somebody pinned a message. That line is also in
// the history, but does not say for how long; hearPin does.
func (mx *localMX) pinnedBy(ctx context.Context, n store.NewMessage, mc *event.MessageEventContent) error {
	if mx.network != "whatsapp" || mc.MsgType != event.MsgNotice || n.ReplyToID == "" {
		return nil
	}
	pin := mc.Body == "Pinned a message"
	if !pin && mc.Body != "Unpinned a message" {
		return nil
	}
	if b, ok := ctx.Value(batchKey{}).(*messageBatch); ok {
		mx.flushBatch(ctx, b)
	}
	if pin {
		return mx.m.store.SetPin(ctx, n.ReplyToID, n.Timestamp, n.Timestamp+pinUsual.Milliseconds(), false)
	}
	return mx.m.store.Unpin(ctx, n.ReplyToID, n.Timestamp)
}

// hearPin notes how long a pin stays.
func (m *Manager) hearPin(login *bridgev2.UserLogin, wa *whatsapp.WhatsAppClient, evt *events.Message) {
	pin := evt.Message.GetPinInChatMessage()
	stay := evt.Message.GetMessageContextInfo().GetMessageAddOnDurationInSecs()
	if stay == 0 {
		stay = evt.RawMessage.GetMessageContextInfo().GetMessageAddOnDurationInSecs()
	}
	if pin.GetType() != waE2E.PinInChatMessage_PIN_FOR_ALL || stay == 0 || !withPeople(evt.Info.Chat) {
		return
	}
	target, err := waid.ParseMessageID(msgconv.KeyToMessageID(m.ctx, wa.Client, evt.Info.Chat, evt.Info.Sender, pin.GetKey()))
	if err != nil {
		return
	}
	chats := m.namesOf(wa, evt.Info.Chat)
	var targets []networkid.MessageID
	for _, chat := range chats {
		for _, who := range m.namesOf(wa, target.Sender) {
			targets = append(targets, waid.MakeMessageID(chat, who, target.ID))
		}
	}
	until := evt.Info.Timestamp.Add(time.Duration(stay) * time.Second).UnixMilli()
	m.queueMessageReceipt(login, waid.MakePortalID(chats[0]), targets, []networkid.UserID{waid.MakeUserID(evt.Info.Sender)}, evt.Info.Timestamp,
		func(ctx context.Context, messageID, _ string, at int64) error {
			return m.store.SetPin(ctx, messageID, at, until, true)
		})
}

// namesOf gives the names that the bridge can have for a person: the hidden ID first, as for a chat
// with them, and the number. Anything else has one name.
func (m *Manager) namesOf(wa *whatsapp.WhatsAppClient, jid types.JID) []types.JID {
	jid = jid.ToNonAD()
	switch jid.Server {
	case types.DefaultUserServer:
		if hidden, _ := wa.GetStore().LIDs.GetLIDForPN(m.ctx, jid); !hidden.IsEmpty() {
			return []types.JID{hidden.ToNonAD(), jid}
		}
	case types.HiddenUserServer:
		if number, _ := wa.GetStore().LIDs.GetPNForLID(m.ctx, jid); !number.IsEmpty() {
			return []types.JID{jid, number.ToNonAD()}
		}
	}
	return []types.JID{jid}
}

// --- events -------------------------------------------------------------------------

// SendEvent plans something in a chat. The people there can say in WhatsApp whether they come.
func (m *Manager) SendEvent(ctx context.Context, chat *model.Chat, e model.ChatEvent) error {
	_, cli, jid, err := m.whatsAppChat(ctx, chat)
	if err != nil {
		return err
	}
	out, err := waEventOf(e)
	if err != nil {
		return err
	}
	return sendRaw(ctx, cli, jid, out)
}

func waEventOf(e model.ChatEvent) (*waE2E.Message, error) {
	secret := make([]byte, 32) // what the answers are encrypted with
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	msg := &waE2E.EventMessage{
		Name: &e.Name, StartTime: proto.Int64(e.Start / 1000), IsCanceled: proto.Bool(false), ExtraGuestsAllowed: proto.Bool(false),
	}
	if e.Notes != "" {
		msg.Description = &e.Notes
	}
	if e.Place != "" {
		msg.Location = &waE2E.LocationMessage{Name: &e.Place}
	}
	if e.Link != "" {
		msg.JoinLink = &e.Link
	}
	if e.End > 0 {
		msg.EndTime = proto.Int64(e.End / 1000)
	}
	return &waE2E.Message{EventMessage: msg, MessageContextInfo: &waE2E.MessageContextInfo{MessageSecret: secret}}, nil
}

// --- tags of members ------------------------------------------------------------------

// SetMemberTag changes what the user says to be in a group; an empty tag takes it away.
func (m *Manager) SetMemberTag(ctx context.Context, chat *model.Chat, tag string) error {
	_, cli, jid, err := m.whatsAppIn(ctx, chat)
	if err != nil {
		return err
	}
	kind := waE2E.ProtocolMessage_GROUP_MEMBER_LABEL_CHANGE
	return sendRaw(ctx, cli, jid, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: &kind, MemberLabel: &waE2E.MemberLabel{Label: &tag, LabelTimestamp: proto.Int64(time.Now().Unix())},
	}}, whatsmeow.SendRequestExtra{AdditionalNodes: &[]waBinary.Node{{
		Tag: "meta", Attrs: waBinary.Attrs{"tag_reason": "user_update", "appdata": "member_tag"},
	}}})
}

// tagIn is the tag that a message tells about who sent it. A message with nothing about it says
// nothing: only the change itself can take a tag away.
func tagIn(msg *waE2E.Message) (tag string, ok bool) {
	if p := msg.GetProtocolMessage(); p.GetType() == waE2E.ProtocolMessage_GROUP_MEMBER_LABEL_CHANGE && p.GetMemberLabel() != nil {
		return p.GetMemberLabel().GetLabel(), true
	}
	for _, part := range []interface{ GetContextInfo() *waE2E.ContextInfo }{
		msg.GetExtendedTextMessage(), msg.GetImageMessage(), msg.GetVideoMessage(), msg.GetAudioMessage(), msg.GetDocumentMessage(), msg.GetStickerMessage(),
	} {
		if tag = part.GetContextInfo().GetMemberLabel().GetLabel(); tag != "" {
			return tag, true
		}
	}
	return "", false
}

// maxTag is how much of a tag is kept. WhatsApp itself allows 30 characters.
const maxTag = 60

// hearTags notes the tag of who sent a message to a group.
func (m *Manager) hearTags(login *bridgev2.UserLogin, evt *events.Message) {
	tag, ok := tagIn(evt.Message)
	if !ok || evt.Info.Chat.Server != types.GroupServer || evt.Info.Sender.IsEmpty() {
		return
	}
	if letters := []rune(tag); len(letters) > maxTag {
		tag = string(letters[:maxTag])
	}
	var people []networkid.UserID
	for _, jid := range []types.JID{evt.Info.Sender, evt.Info.SenderAlt} {
		if !jid.IsEmpty() {
			people = append(people, waid.MakeUserID(jid))
		}
	}
	at := evt.Info.Timestamp
	login.QueueRemoteEvent(&simplevent.Receipt{
		EventMeta: simplevent.EventMeta{
			Type: bridgev2.RemoteEventDeliveryReceipt, OnlyExisting: true, Timestamp: at,
			PortalKey: networkid.PortalKey{ID: waid.MakePortalID(evt.Info.Chat), Receiver: login.ID},
			Sender:    bridgev2.EventSender{Sender: people[0]},
			PreHandleWithResultFunc: func(ctx context.Context, portal *bridgev2.Portal) *bridgev2.EventHandlingResult {
				res := bridgev2.EventHandlingResultSuccess
				person := string(memberOf(ctx, portal, people))
				if _, err := m.store.SetMemberTag(ctx, store.ChatIDFromRoom(string(portal.MXID)), person, tag, readTime(at)); err != nil {
					res = bridgev2.EventHandlingResultFailed.WithError(err)
				}
				return &res
			},
		},
	})
}

// --- permissions of a group -----------------------------------------------------------

// Permissions tells what only admins can do in a group.
func (m *Manager) Permissions(ctx context.Context, chat *model.Chat) (*model.GroupPermissions, error) {
	_, cli, jid, err := m.whatsAppIn(ctx, chat)
	if err != nil {
		return nil, err
	}
	info, err := cli.GetGroupInfo(ctx, jid)
	if err != nil {
		return nil, err
	}
	return &model.GroupPermissions{
		AdminsEdit: info.IsLocked, AdminsSend: info.IsAnnounce, Approve: info.IsJoinApprovalRequired,
		AdminsAdd: info.MemberAddMode != types.GroupMemberAddModeAllMember,
	}, nil
}

// SetPermissions changes who can do what in a group. Only its admins can.
func (m *Manager) SetPermissions(ctx context.Context, chat *model.Chat, p model.GroupPermissionsPatch) error {
	_, cli, jid, err := m.whatsAppIn(ctx, chat)
	if err != nil {
		return err
	}
	for _, change := range []struct {
		to  *bool
		set func(on bool) error
	}{
		{p.AdminsEdit, func(on bool) error { return cli.SetGroupLocked(ctx, jid, on) }},
		{p.AdminsSend, func(on bool) error { return cli.SetGroupAnnounce(ctx, jid, on) }},
		{p.Approve, func(on bool) error { return cli.SetGroupJoinApprovalMode(ctx, jid, on) }},
		{p.AdminsAdd, func(on bool) error {
			mode := types.GroupMemberAddModeAllMember
			if on {
				mode = types.GroupMemberAddModeAdmin
			}
			return cli.SetGroupMemberAddMode(ctx, jid, mode)
		}},
	} {
		if change.to == nil {
			continue
		}
		if err = change.set(*change.to); err != nil {
			return adminError(err)
		}
	}
	return nil
}

// --- groups in common -----------------------------------------------------------------

// GroupsWith lists the groups that somebody is in too, for all the names they have on the networks.
func (m *Manager) GroupsWith(ctx context.Context, people []model.Identity) ([]*model.Chat, error) {
	var rooms []string
	for _, p := range people {
		nb, err := m.net(p.Network)
		if err != nil {
			continue // a network that is off
		}
		rooms = append(rooms, nb.mx.roomsWith(networkid.UserID(p.RemoteID))...)
	}
	return m.store.VisibleGroups(ctx, rooms)
}

func (mx *localMX) roomsWith(person networkid.UserID) (out []string) {
	ghost := mx.FormatGhostMXID(person)
	mx.mu.Lock()
	defer mx.mu.Unlock()
	for roomID, r := range mx.rooms {
		if member := r.Members[ghost]; member != nil && member.Membership == event.MembershipJoin {
			out = append(out, string(roomID))
		}
	}
	return out
}

// --- links to a call --------------------------------------------------------------------

// linkCaller gives what makes links to a call for an account, when its network has them.
func (m *Manager) linkCaller(ul *bridgev2.UserLogin) (*waCaller, bool) {
	by, _ := m.callers.Load(AccountID(string(ul.Bridge.ID), ul.ID))
	w, ok := by.(*waCaller)
	return w, ok
}

func (m *Manager) linksCalls(ul *bridgev2.UserLogin) bool {
	_, ok := m.linkCaller(ul)
	return ok
}

func (w *waCaller) callLink(ctx context.Context, video bool) (string, error) {
	link, err := w.out.CreateCallLink(ctx, meowcaller.CallLinkOptions{Video: video})
	if err != nil {
		return "", err
	}
	return link.URL, nil
}

// --- privacy settings of the account ------------------------------------------------------

var errNoPrivacy = errors.New("this network has no privacy settings that Atrium can change")

// Privacy tells who may see what of an account, as the network keeps it for all its devices.
func (m *Manager) Privacy(ctx context.Context, accountID string) (*model.PrivacySettings, error) {
	p, err := m.privacyOf(ctx, accountID)
	if err != nil {
		return nil, err
	}
	return p.read(ctx)
}

// SetPrivacy changes who may see what of an account, also on its other devices.
func (m *Manager) SetPrivacy(ctx context.Context, accountID string, change model.PrivacyPatch) error {
	p, err := m.privacyOf(ctx, accountID)
	if err != nil {
		return err
	}
	return p.change(ctx, change)
}

// privacyKeeper reads and changes the privacy settings that a network keeps for an account.
type privacyKeeper interface {
	read(ctx context.Context) (*model.PrivacySettings, error)
	change(ctx context.Context, p model.PrivacyPatch) error
}

func (m *Manager) privacyOf(ctx context.Context, accountID string) (privacyKeeper, error) {
	_, ul, err := m.connectedLogin(ctx, accountID)
	if err != nil {
		return nil, err
	}
	switch c := ul.Client.(type) {
	case *whatsapp.WhatsAppClient:
		if c.Client != nil {
			return waPrivacy{m, c.Client, accountID}, nil
		}
	case *telegram.TelegramClient:
		cli, _, _, err := insideTelegram(c)
		if err != nil {
			return nil, err
		}
		if cli != nil {
			return tgPrivacy{cli.API()}, nil
		}
	default:
		return nil, errNoPrivacy
	}
	return nil, errNotConnected
}

type waPrivacy struct {
	m         *Manager
	cli       *whatsmeow.Client
	accountID string
}

func (w waPrivacy) read(ctx context.Context) (*model.PrivacySettings, error) {
	// Ask again: they can have changed on the phone.
	found, err := w.cli.TryFetchPrivacySettings(ctx, true)
	if err != nil {
		return nil, err
	}
	out := privacyFrom(*found)
	// WhatsApp does not tell the timer, so this is the last one that was chosen here.
	last, err := w.m.store.CoreState(ctx, timerKey(w.accountID))
	if err != nil {
		return nil, err
	}
	if seconds, err := strconv.ParseInt(last, 10, 64); err == nil {
		out.Timer = &seconds
	}
	return &out, nil
}

func timerKey(accountID string) string { return "default_timer:" + accountID }

func privacyFrom(s types.PrivacySettings) model.PrivacySettings {
	receipts := s.ReadReceipts != types.PrivacySettingNone
	return model.PrivacySettings{
		LastSeen: seenBy(s.LastSeen), Online: seenBy(s.Online), Photo: seenBy(s.Profile), About: seenBy(s.Status),
		Groups: seenBy(s.GroupAdd), Calls: seenBy(s.CallAdd), ReadReceipts: &receipts,
	}
}

// seenBy gives our name for who may see something.
func seenBy(v types.PrivacySetting) string {
	switch v {
	case types.PrivacySettingNone:
		return model.SeenByNobody
	case types.PrivacySettingContacts, types.PrivacySettingKnown:
		return model.SeenByContacts
	case types.PrivacySettingContactBlacklist, types.PrivacySettingContactAllowlist:
		return model.SeenByMost
	case types.PrivacySettingMatchLastSeen:
		return model.SeenLikeLast
	}
	return model.SeenByAll
}

func (w waPrivacy) change(ctx context.Context, p model.PrivacyPatch) error {
	if p.Phone != nil || p.Forwards != nil {
		return errors.New("WhatsApp does not have this setting") //nolint:staticcheck // a name starts it
	}
	people := map[string]types.PrivacySetting{
		model.SeenByAll: types.PrivacySettingAll, model.SeenByContacts: types.PrivacySettingContacts, model.SeenByNobody: types.PrivacySettingNone,
	}
	for _, change := range []struct {
		name types.PrivacySettingType
		to   *string
		can  map[string]types.PrivacySetting
	}{
		{types.PrivacySettingTypeLastSeen, p.LastSeen, people},
		{types.PrivacySettingTypeProfile, p.Photo, people},
		{types.PrivacySettingTypeStatus, p.About, people},
		{types.PrivacySettingTypeGroupAdd, p.Groups, people},
		{types.PrivacySettingTypeOnline, p.Online, map[string]types.PrivacySetting{
			model.SeenByAll: types.PrivacySettingAll, model.SeenLikeLast: types.PrivacySettingMatchLastSeen,
		}},
		{types.PrivacySettingTypeCallAdd, p.Calls, map[string]types.PrivacySetting{
			model.SeenByAll: types.PrivacySettingAll, model.SeenByContacts: types.PrivacySettingKnown,
		}},
	} {
		if change.to == nil {
			continue
		}
		value, ok := change.can[*change.to]
		if !ok {
			return errors.New("WhatsApp does not have this choice") //nolint:staticcheck // a name starts it
		}
		if _, err := w.cli.SetPrivacySetting(ctx, change.name, value); err != nil {
			return err
		}
	}
	if p.ReadReceipts != nil {
		value := types.PrivacySettingNone
		if *p.ReadReceipts {
			value = types.PrivacySettingAll
		}
		if _, err := w.cli.SetPrivacySetting(ctx, types.PrivacySettingTypeReadReceipts, value); err != nil {
			return err
		}
	}
	if p.Timer != nil {
		if err := w.cli.SetDefaultDisappearingTimer(ctx, time.Duration(*p.Timer)*time.Second); err != nil {
			return err
		}
		return w.m.store.SetCoreState(ctx, timerKey(w.accountID), strconv.FormatInt(*p.Timer, 10))
	}
	return nil
}
