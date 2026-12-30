package bridges

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// threadNet is a serverNet whose first old message in a chat began a thread. It gives two answers at a time.
type threadNet struct {
	*serverNet
	replies map[networkid.PortalID]int
	down    bool // no answers in threads
	threads int  // questions about them
}

func firstOld(chat networkid.PortalID) networkid.MessageID {
	return networkid.MessageID(string(chat) + "-old-1")
}

func (c *threadNet) list(_ context.Context, _ bridgev2.NetworkAPI, portal *bridgev2.Portal, cursor string) ([]threadRoot, string, error) {
	if cursor == "" { // the thread is on the second page
		return nil, "older", nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if n := c.replies[portal.ID]; n > 0 {
		return []threadRoot{{firstOld(portal.ID), n}}, "", nil
	}
	return nil, "", nil
}

func (c *threadNet) FetchMessages(ctx context.Context, p bridgev2.FetchMessagesParams) (*bridgev2.FetchMessagesResponse, error) {
	if p.ThreadRoot == "" {
		return c.serverNet.FetchMessages(ctx, p)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.threads++
	if c.down {
		return nil, errors.New("503")
	}
	after, chat := 0, p.Portal.ID
	_, _ = fmt.Sscanf(string(p.AnchorMessage.ID), string(chat)+"-reply-%d", &after)
	resp := &bridgev2.FetchMessagesResponse{Forward: true, HasMore: after+2 < c.replies[chat], AggressiveDeduplication: true}
	for nr := after + 1; nr <= min(after+2, c.replies[chat]); nr++ {
		resp.Messages = append(resp.Messages, &bridgev2.BackfillMessage{
			ID: networkid.MessageID(fmt.Sprintf("%s-reply-%d", chat, nr)), Sender: bridgev2.EventSender{Sender: networkid.UserID(chat)},
			Timestamp: time.Now().Add(-time.Hour + time.Duration(nr)*time.Minute),
			ConvertedMessage: &bridgev2.ConvertedMessage{ThreadRoot: &p.ThreadRoot, Parts: []*bridgev2.ConvertedMessagePart{{
				Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: fmt.Sprintf("Answer %d", nr)},
			}}},
		})
	}
	return resp, nil
}

func startThreads(t *testing.T, old, replies map[networkid.PortalID]int) (*Manager, *threadNet) {
	t.Helper()
	net := &threadNet{replies: replies}
	m, server := startServer(t, Connector{HistoryPause: time.Millisecond, Threads: net.list}, old)
	net.serverNet = server
	server.login.Client = net
	return m, net
}

func threadOf(t *testing.T, m *Manager) (*model.Chat, []*model.Message) {
	t.Helper()
	ctx := context.Background()
	chats, _, err := m.store.ListChats(ctx, store.ChatFilter{})
	if err != nil || len(chats) == 0 {
		t.Fatal(chats, err)
	}
	messages, _, err := m.store.ListMessages(ctx, []string{chats[0].ID}, 0, 200)
	if err != nil {
		t.Fatal(err)
	}
	for _, msg := range messages {
		if msg.ThreadCount > 0 {
			thread, err := m.store.Thread(ctx, msg.ID)
			if err != nil {
				t.Fatal(err)
			}
			return chats[0], thread
		}
	}
	return chats[0], nil
}

func TestTheAnswersInThreadsComeInToo(t *testing.T) {
	m, net := startThreads(t, map[networkid.PortalID]int{"anna": 3}, map[networkid.PortalID]int{"anna": 5})
	before, _ := threadOf(t, m)
	start(t, m)
	if st := networkIs(t, m, "the end", ended); st.State != model.HistoryDone || st.Messages != 1+3+5 {
		t.Errorf("after: %+v", st)
	}
	chat, thread := threadOf(t, m)
	if len(thread) != 1+5 || thread[1].Text != "Answer 1" || thread[5].Text != "Answer 5" {
		t.Errorf("thread: %d messages", len(thread))
	}
	if chat.UnreadCount != before.UnreadCount {
		t.Errorf("%d unread, was %d", chat.UnreadCount, before.UnreadCount)
	}
	asked := net.threads
	start(t, m)
	networkIs(t, m, "the end", ended)
	if net.threads != asked {
		t.Error("a complete chat was asked about again")
	}
}

// The threads of a chat that was complete before Atrium knew about them.
func TestAThreadIsFilledWhereItMisses(t *testing.T) {
	m, net := startThreads(t, map[networkid.PortalID]int{"anna": 3}, map[networkid.PortalID]int{"anna": 5})
	net.down = true
	start(t, m)
	if st := networkIs(t, m, "the end", ended); st.State != model.HistoryIdle || st.Done != 0 || st.Messages != 1+3 {
		t.Errorf("without an answer: %+v", st)
	}
	net.mu.Lock()
	net.down = false
	pages := net.asked["anna"]
	net.mu.Unlock()
	start(t, m)
	if st := networkIs(t, m, "the threads", func(st model.HistoryImport) bool { return st.State == model.HistoryDone }); st.Messages != 1+3+5 {
		t.Errorf("after: %+v", st)
	}
	if net.asked["anna"] != pages {
		t.Error("the chat itself was read again")
	}
}

func TestTheChannelsOfSlackComeIn(t *testing.T) {
	for _, c := range registry {
		if in := c.HistoryChannels && c.Threads != nil; in != (c.Network == "slack") {
			t.Errorf("%s: %v", c.Network, in)
		}
	}
}
