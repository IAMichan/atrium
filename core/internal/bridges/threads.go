package bridges

import (
	"context"
	"errors"
	"time"

	slackgo "github.com/slack-go/slack"
	slack "go.mau.fi/mautrix-slack/pkg/connector"
	"go.mau.fi/mautrix-slack/pkg/slackid"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// The history of a Slack chat has only the first message of a thread, and says how many answers there
// are. Each thread is a question of its own. The bridge can ask them all together with a page, but then
// a page with a hundred threads is a hundred questions at once, and an answer that fails is lost without
// a word. So the import does it, at its own pace, once the chat itself is complete: it goes through the
// chat again, only to see which threads there are, and gets those that have answers it does not have.

const (
	threadsAtOnce = 200 // messages in a page that is only read to find the threads
	repliesAtOnce = 200
)

// threadRoot is the first message of a thread.
type threadRoot struct {
	ID      networkid.MessageID
	Replies int
}

// threadLister gives the threads in one page of a chat, newest first, and where the next page begins:
// "" when this was the last one.
type threadLister func(ctx context.Context, client bridgev2.NetworkAPI, portal *bridgev2.Portal, cursor string) (roots []threadRoot, next string, err error)

func slackThreads(ctx context.Context, client bridgev2.NetworkAPI, portal *bridgev2.Portal, cursor string) ([]threadRoot, string, error) {
	sc, ok := client.(*slack.SlackClient)
	if !ok || sc.GetClient() == nil {
		return nil, "", errNotConnected
	}
	team, channel := slackid.ParsePortalID(portal.ID)
	page, err := sc.GetClient().GetConversationHistoryContext(ctx, &slackgo.GetConversationHistoryParameters{
		ChannelID: channel, Cursor: cursor, Limit: threadsAtOnce,
	})
	if threadIsGone(err) {
		return nil, "", nil
	} else if err != nil {
		return nil, "", err
	}
	var roots []threadRoot
	for _, msg := range page.Messages {
		// An answer that was also sent to the channel is in here too, and belongs to its thread.
		if msg.ReplyCount > 0 && (msg.ThreadTimestamp == "" || msg.ThreadTimestamp == msg.Timestamp) {
			roots = append(roots, threadRoot{slackid.MakeMessageID(team, channel, msg.Timestamp), msg.ReplyCount})
		}
	}
	if !page.HasMore {
		return roots, "", nil
	}
	return roots, page.ResponseMetaData.NextCursor, nil
}

// threadIsGone says that there is nothing to get, now or later.
func threadIsGone(err error) bool {
	var said slackgo.SlackErrorResponse
	return errors.As(err, &said) && (said.Err == "channel_not_found" || said.Err == "thread_not_found")
}

// readThreads gets the answers in the threads of a chat. It is true when this run is done with the chat,
// also when an answer did not come: the chat is then not complete, and the next run tries again.
func (m *Manager) readThreads(ctx context.Context, h *historyImport, nb *netBridge, chat *model.Chat) bool {
	portal, err := nb.br.GetPortalByMXID(ctx, id.RoomID(chat.RoomID))
	if err != nil || portal == nil {
		return ctx.Err() == nil
	}
	have, err := nb.threadReplies(ctx, portal)
	if err != nil {
		m.log.Warn().Err(err).Str("network", chat.Network).Msg("Could not see which threads are here")
		return ctx.Err() == nil
	}
	nb.mx.spare(chat.RoomID, true)
	defer nb.mx.spare(chat.RoomID, false)
	for cursor := ""; ; {
		var roots []threadRoot
		var next string
		err = m.askInTurn(ctx, h, chat, func(ctx context.Context, ul *bridgev2.UserLogin) (err error) {
			roots, next, err = h.conn.Threads(ctx, ul.Client, portal, cursor)
			return err
		})
		for _, root := range roots {
			if err == nil && have[root.ID] < root.Replies {
				err = m.readThread(ctx, h, nb, chat, portal, root.ID)
			}
		}
		switch {
		case ctx.Err() != nil || errors.Is(err, errNotConnected) || m.isAway(chat.Network):
			return false
		case errors.Is(err, store.ErrNotFound):
			return true
		case err != nil:
			m.log.Warn().Err(err).Str("network", chat.Network).Msg("The threads of a chat do not come in")
			return true
		case next == "" || next == cursor:
			if err = m.store.EndThreads(ctx, chat.ID); err != nil {
				m.log.Warn().Err(err).Msg("Could not remember that the threads of a chat are here")
			}
			return true
		}
		cursor = next
	}
}

// readThread gets all answers of one thread. What is here already is left out, so it does not matter
// which part that is: an answer that came in live says nothing about the ones before it.
func (m *Manager) readThread(ctx context.Context, h *historyImport, nb *netBridge, chat *model.Chat, portal *bridgev2.Portal, root networkid.MessageID) error {
	from, err := nb.br.DB.Message.GetFirstPartByID(ctx, portal.Receiver, root)
	if err != nil || from == nil {
		return err // without its first message there is no thread to show
	}
	for {
		var page *bridgev2.FetchMessagesResponse
		var last *database.Message
		err = m.askInTurn(ctx, h, chat, func(ctx context.Context, ul *bridgev2.UserLogin) error {
			api, ok := ul.Client.(bridgev2.BackfillingNetworkAPI)
			if !ok {
				return errNotConnected
			}
			var err error
			page, err = api.FetchMessages(ctx, bridgev2.FetchMessagesParams{
				Portal: portal, ThreadRoot: root, Forward: true, AnchorMessage: from, Count: repliesAtOnce,
			})
			if threadIsGone(err) {
				page = nil
				return nil
			} else if err != nil || page == nil || len(page.Messages) == 0 {
				return err
			}
			end := page.Messages[len(page.Messages)-1]
			last = &database.Message{ID: end.ID, Timestamp: end.Timestamp}
			replies := portal.Internal().CutoffMessages(ctx, page.Messages, true, true, from)
			if len(replies) == 0 {
				return nil
			}
			// Not as something new, or old answers would count as unread, and not as read either: that
			// would say so of the whole chat.
			return portal.Internal().SendBatch(ctx, ul, replies, false, false, true)
		})
		if err != nil || page == nil || !page.HasMore || last == nil || last.ID == from.ID {
			return err
		}
		from = last
	}
}

// askInTurn puts one question to the network when its turn is there. Without an answer it asks once
// more, after a rest.
func (m *Manager) askInTurn(ctx context.Context, h *historyImport, chat *model.Chat, question func(context.Context, *bridgev2.UserLogin) error) error {
	for misses := 0; pause(ctx, time.Until(h.next)) && m.letOwnGoFirst(ctx, chat.Network); {
		if m.media.CheckRoom(0) != nil {
			m.restHistory(ctx, h, model.HistoryFull, historyRest)
			continue
		}
		m.showHistory(ctx, h, chat.Title, false)
		_, ul, err := m.connectedLogin(ctx, chat.AccountID)
		if err != nil {
			return err
		}
		asking, cancel := context.WithTimeout(ctx, historyTimeout)
		err = question(asking, ul)
		cancel()
		h.next = time.Now().Add(h.between())
		if err == nil {
			h.answer(true)
			return nil
		}
		if misses++; misses > 1 || ctx.Err() != nil || errors.Is(err, errNotConnected) || errors.Is(err, store.ErrNotFound) {
			return err
		}
		m.log.Debug().Err(err).Str("network", chat.Network).Msg("The import of threads has to wait")
		m.restHistory(ctx, h, model.HistoryPhone, h.longerRest())
	}
	return ctx.Err()
}

// threadReplies counts the answers that are here, for each thread of a chat.
func (nb *netBridge) threadReplies(ctx context.Context, portal *bridgev2.Portal) (map[networkid.MessageID]int, error) {
	rows, err := nb.db.Query(ctx, `
		SELECT thread_root_id, count(DISTINCT id) FROM message
		WHERE bridge_id = $1 AND room_id = $2 AND room_receiver = $3 AND thread_root_id <> '' GROUP BY thread_root_id`,
		nb.br.ID, portal.ID, portal.Receiver)
	if err != nil {
		return nil, err
	}
	out := map[networkid.MessageID]int{}
	for rows.Next() {
		var root networkid.MessageID
		var n int
		if err = rows.Scan(&root, &n); err != nil {
			_ = rows.Close()
			return nil, err
		}
		out[root] = n
	}
	return out, errors.Join(rows.Err(), rows.Close())
}
