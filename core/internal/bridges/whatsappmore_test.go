package bridges

import (
	"testing"
	"time"

	"maunium.net/go/mautrix/event"

	"github.com/IAMichan/atrium/core/internal/store"
)

func TestPinsFromTheNetwork(t *testing.T) {
	m, st, client, _ := startFake(t)
	chat := openChat(t, st, client, "c-1")
	first := lastMessage(t, st, chat.ID, "text")
	mx := newLocalMX(m, "whatsapp")
	at := time.Now().UnixMilli()
	says := func(body string, at int64) int {
		t.Helper()
		if err := mx.pinnedBy(t.Context(), store.NewMessage{ReplyToID: first.ID, Timestamp: at}, &event.MessageEventContent{MsgType: event.MsgNotice, Body: body}); err != nil {
			t.Fatal(err)
		}
		pins, err := st.Pins(t.Context(), chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		return len(pins)
	}
	for _, step := range []struct {
		body string
		at   int64
		want int
	}{
		{"Something else", at, 0}, {"Pinned a message", at, 1}, {"Unpinned a message", at + 1, 0}, {"Pinned a message", at - 30*24*3600_000, 0},
	} {
		if got := says(step.body, step.at); got != step.want {
			t.Errorf("after %q: %d pins, want %d", step.body, got, step.want)
		}
	}
}
