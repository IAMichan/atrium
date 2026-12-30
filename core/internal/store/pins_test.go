package store

import (
	"errors"
	"slices"
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestPins(t *testing.T) {
	s, ctx := open(t), t.Context()
	bob := dm(t, s, "whatsapp", "bob", "Bob")
	for _, id := range []string{"1", "2", "3"} {
		add(t, s, NewMessage{ID: id, ChatID: bob.ID, SenderID: "bob", Text: id, Timestamp: 1000})
	}
	later := now() + 60_000
	pin := func(id string, at, until int64, exact bool) {
		t.Helper()
		if err := s.SetPin(ctx, id, at, until, exact); err != nil {
			t.Fatal(err)
		}
	}
	pinned := func() (ids []string) {
		for _, m := range must[[]*model.Message](t)(s.Pins(ctx, bob.ID)) {
			ids = append(ids, m.ID)
		}
		return ids
	}
	pin("1", 10, later, false)
	pin("2", 20, later, false)
	pin("3", 5, now()-1, true) // over
	pin("nothing", 5, later, true)
	if got := pinned(); !slices.Equal(got, []string{"2", "1"}) {
		t.Errorf("pinned: %v", got)
	}
	if m := must[*model.Message](t)(s.GetMessage(ctx, "2")); m.PinnedAt != 20 {
		t.Errorf("the message says %d", m.PinnedAt)
	}
	// The exact time counts, whichever of the two comes first.
	pin("1", 10, now()-1, true)
	pin("1", 10, later, false)
	if got := pinned(); !slices.Equal(got, []string{"2"}) {
		t.Errorf("after the exact time: %v", got)
	}
	if err := errors.Join(s.Unpin(ctx, "2", 15)); err != nil || len(pinned()) != 1 {
		t.Errorf("an old unpin took it away: %v", err)
	}
	if err := s.Unpin(ctx, "2", 30); err != nil || len(pinned()) != 0 {
		t.Errorf("still pinned: %v", err)
	}
}

func TestEventsInAChat(t *testing.T) {
	s, ctx := open(t), t.Context()
	bob := dm(t, s, "whatsapp", "bob", "Bob")
	n := NewMessage{ID: "1", ChatID: bob.ID, SenderID: "bob", Timestamp: 1000}
	n.SetEvent(model.ChatEvent{Name: "Dinner", Place: "At home", Start: 5000})
	if m := add(t, s, n); m.Kind != model.KindEvent || m.Text != "Dinner" || m.Event == nil || m.Event.Place != "At home" {
		t.Errorf("sent: %+v", m)
	}
	if err := s.SetEvent(ctx, "1", model.ChatEvent{Name: "Lunch", Start: 6000, Canceled: true}); err != nil {
		t.Fatal(err)
	}
	if m := must[*model.Message](t)(s.GetMessage(ctx, "1")); m.Text != "Lunch" || *m.Event != (model.ChatEvent{Name: "Lunch", Start: 6000, Canceled: true}) {
		t.Errorf("changed: %+v", m.Event)
	}
	if err := s.SetEvent(ctx, "2", model.ChatEvent{Name: "x"}); !errors.Is(err, ErrNotFound) {
		t.Errorf("of nothing: %v", err)
	}
}
