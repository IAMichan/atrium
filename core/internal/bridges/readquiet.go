package bridges

import (
	"context"
	"slices"
	"time"

	whatsapp "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"

	"github.com/IAMichan/atrium/core/internal/model"
)

// A chat that is read privately tells the others nothing, but the phone of the user may know. WhatsApp
// has a receipt for that, "read-self": its own apps send it when read receipts are off, and it only
// goes to the other devices of the user. The other networks have nothing like it in their connectors.
//
// The bridge does not hear of it: what it keeps as read is what the others know, and an answer that
// does tell it (tellAnswered) goes on from there.

const (
	// quietReach is how many messages of a chat are named at most.
	quietReach = 1000
	// receiptSize is how many messages go in one receipt.
	receiptSize = 200
)

// MarkReadQuietly tells only the user's own devices that the unread messages of a chat were read.
func (m *Manager) MarkReadQuietly(ctx context.Context, chat *model.Chat) error {
	// Who looked at a status update is a choice of its own, see TellSeen.
	if chat.Network != "whatsapp" || chat.Kind == "status" || chat.UnreadCount <= 0 {
		return nil
	}
	ids, err := m.store.LastReceived(ctx, chat.ID, min(chat.UnreadCount, quietReach))
	if err != nil || len(ids) == 0 {
		return err
	}
	nb, err := m.net(chat.Network)
	if err != nil {
		return err
	}
	go m.tellOwnDevices(nb, chat, ids)
	return nil
}

func (m *Manager) tellOwnDevices(nb *netBridge, chat *model.Chat, ids []string) {
	log := m.log.With().Str("action", "read quietly").Str("chat_id", chat.ID).Logger()
	defer func() {
		if v := recover(); v != nil {
			log.Error().Any("panic", v).Msg("Telling the own devices that a chat was read panicked")
		}
	}()
	if !m.waitForSmall(m.ctx, nb.conn.Pace, chat.AccountID) {
		return // Atrium stops
	}
	ctx, cancel := context.WithTimeout(m.ctx, asideTimeout)
	defer cancel()
	_, ul, err := m.connectedLogin(ctx, chat.AccountID)
	if err != nil {
		log.Warn().Err(err).Msg("Could not tell the own devices that a chat was read")
		return
	}
	wa, ok := ul.Client.(*whatsapp.WhatsAppClient)
	if !ok || wa.Client == nil {
		return
	}
	// As the bridge does: older messages can have the number of the other person in their name, while the
	// chat goes by the hidden ID now.
	portal, err := nb.br.GetPortalByMXID(ctx, id.RoomID(chat.RoomID))
	if err != nil || portal == nil {
		return
	}
	jid, err := waid.ParsePortalID(portal.ID)
	if err != nil {
		return
	}
	for _, r := range quietReceipts(m.messageNames(ctx, nb, ids)) {
		if err = wa.Client.MarkRead(ctx, r.ids, time.Now(), jid, r.sender, types.ReceiptTypeReadSelf); err != nil {
			log.Warn().Err(err).Msg("Could not tell the own devices that a chat was read")
			return
		}
	}
}

// messageNames gives the names that the network has for messages, newest first. A message that just came in
// is in the bridge's own database a moment later than here, so that one is worth a short wait.
func (m *Manager) messageNames(ctx context.Context, nb *netBridge, ids []string) (names []networkid.MessageID) {
	for i, msgID := range ids {
		for try := 0; ; try++ {
			msg, err := nb.br.DB.Message.GetPartByMXID(ctx, EventIDFromMessage(msgID))
			if err == nil && msg != nil {
				if !slices.Contains(names, msg.ID) { // a message can have more parts
					names = append(names, msg.ID)
				}
				break
			}
			if i > 0 || try == 20 || ctx.Err() != nil {
				break
			}
			sleep(ctx, 100*time.Millisecond)
		}
	}
	return names
}

type quietReceipt struct {
	sender types.JID
	ids    []types.MessageID
}

// quietReceipts makes one receipt for each sender in a chat, or more when there is much. A direct chat and a
// channel name no sender.
func quietReceipts(names []networkid.MessageID) (out []quietReceipt) {
	for _, name := range names {
		p, err := waid.ParseMessageID(name)
		if err != nil {
			continue
		}
		sender := p.Sender
		if sender == p.Chat {
			sender = types.EmptyJID
		}
		i := slices.IndexFunc(out, func(r quietReceipt) bool {
			return r.sender == sender && len(r.ids) < receiptSize
		})
		if i < 0 {
			i = len(out)
			out = append(out, quietReceipt{sender: sender})
		}
		out[i].ids = append(out[i].ids, p.ID)
	}
	return out
}
