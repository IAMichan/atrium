package bridges

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestQuietReceipts(t *testing.T) {
	bob, kai := types.NewJID("1", types.HiddenUserServer), types.NewJID("2", types.HiddenUserServer)
	group := types.NewJID("9", types.GroupServer)
	got := quietReceipts([]networkid.MessageID{
		waid.MakeMessageID(group, bob, "A"), waid.MakeMessageID(group, kai, "B"), waid.MakeMessageID(group, bob, "C"),
		waid.MakeMessageID(bob, bob, "D"), "not a name",
	})
	want := []quietReceipt{
		{bob, []types.MessageID{"A", "C"}}, {kai, []types.MessageID{"B"}}, {types.EmptyJID, []types.MessageID{"D"}},
	}
	if !slices.EqualFunc(got, want, func(a, b quietReceipt) bool {
		return a.sender == b.sender && slices.Equal(a.ids, b.ids)
	}) {
		t.Errorf("got %v, want %v", got, want)
	}

	var many []networkid.MessageID
	for i := range receiptSize + 1 {
		many = append(many, waid.MakeMessageID(bob, bob, fmt.Sprint("M", i)))
	}
	if got = quietReceipts(many); len(got) != 2 || len(got[0].ids) != receiptSize || len(got[1].ids) != 1 {
		t.Errorf("%d messages went in %d receipts", len(many), len(got))
	}
}

// Only what came in and was not read yet is named, and the network of the others hears nothing.
func TestReadingQuietlyNamesTheUnreadMessages(t *testing.T) {
	m, st, slow, chat := startSlow(t)
	ctx := context.Background()
	slow.delay = 0
	sendQuickly(t, m, st, chat)
	for _, id := range []string{"in-2", "in-3"} {
		slow.receive("bob", "bob", id, "Hello "+id)
	}
	chat = eventually(t, "the unread messages", func() (*model.Chat, bool) {
		c, err := st.GetChat(ctx, chat.ID)
		return c, err == nil && c.UnreadCount == 2
	})
	ids, err := st.LastReceived(ctx, chat.ID, chat.UnreadCount)
	if err != nil {
		t.Fatal(err)
	}
	nb, err := m.net(chat.Network)
	if err != nil {
		t.Fatal(err)
	}
	if got := m.messageNames(ctx, nb, ids); !slices.Equal(got, []networkid.MessageID{"in-3", "in-2"}) {
		t.Errorf("got %v", got)
	}
	if ids, err = st.LastReceived(ctx, chat.ID, 10); err != nil || len(ids) != 3 {
		t.Errorf("an own message counts as received: %v %v", ids, err)
	}
	if err = m.MarkReadQuietly(ctx, chat); err != nil || slow.receipts() != 0 {
		t.Errorf("a network without a quiet receipt heard %d: %v", slow.receipts(), err)
	}
}
