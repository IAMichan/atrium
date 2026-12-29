package bridges

import (
	"context"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestASilentChatIsOnlyLeftWhenThePhoneIsThere(t *testing.T) {
	start := time.Now()
	at := func(n int) time.Time { return start.Add(time.Duration(n) * silentFor) }
	fresh := func() *historyImport { return &historyImport{silent: map[string]chatSilence{}} }

	h := fresh()
	for i := range 50 {
		if h.silentAbout("a", at(i), start.Add(-time.Hour)) {
			t.Fatal("it left a chat while the phone was off")
		}
	}
	// The phone is back: that counts from here on, and not for all the time before.
	if h.silentAbout("a", at(50), at(50)) {
		t.Error("it left a chat after one time")
	}
	if h.silentAbout("a", at(50).Add(time.Minute), at(51)) {
		t.Error("it did not wait for the next question")
	}
	if !h.silentAbout("a", at(51), at(51)) {
		t.Error("it goes on for ever")
	}

	h = fresh()
	h.silentAbout("a", at(0), time.Time{})
	h.silentAbout("a", at(1), at(1))
	h.answeredAbout("a")
	if h.silentAbout("a", at(2), at(2)) || h.silentAbout("a", at(3), at(3)) {
		t.Error("an answer did not start the count again")
	}
}

func TestTheImportEndsWithoutAChatThatThePhoneIsSilentAbout(t *testing.T) {
	old := silentFor
	silentFor = time.Hour // the answers about the other chats are signs of the phone too
	t.Cleanup(func() { silentFor = old })
	m, net := startDisk(t, "1@lid", "2@lid")
	net.silent = "1@lid"
	ctx := context.Background()
	if err := m.SetHistoryImport(ctx, "", true, true); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a question without an answer", func() (bool, bool) { return true, net.unanswered.Load() > 10 })
	h := m.historyOf("")
	st := historyIs(t, m, "the other chats", func(st model.HistoryImport) bool { return st.Done == st.Chats-1 })
	if st.State == model.HistoryIdle {
		t.Fatal("it stopped without a sign of the phone")
	}
	h.mu.Lock()
	silentFor = time.Millisecond
	h.mu.Unlock()
	for i := 0; i < 500; i++ { // the phone shows that it is there, now and then
		h.mu.Lock()
		h.heard = time.Now()
		running := h.stop != nil
		h.mu.Unlock()
		if !running {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	st = historyIs(t, m, "the end", func(st model.HistoryImport) bool { return st.State == model.HistoryIdle })
	if st.Done != st.Chats-1 {
		t.Errorf("after: %+v", st)
	}
	if flag, _ := m.store.CoreState(ctx, historyFlag); flag != "" {
		t.Error("it would start again after a restart")
	}
}
