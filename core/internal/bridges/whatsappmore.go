package bridges

import (
	"context"
	"crypto/rand"
	"errors"
	"time"

	"github.com/purpshell/meowcaller"
	whatsapp "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/msgconv"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// This file has what WhatsApp can and the bridge library has no words for: pinned messages, events
// and links to a call.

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
