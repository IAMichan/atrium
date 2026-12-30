package store

import (
	"context"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
)

func sealed(t *testing.T, text string) string {
	t.Helper()
	k := secret.NewKey()
	return "Secret message. Only Atrium can open it.\n" + must[string](t)(secret.Seal(k, []secret.Public{k.Public()}, text))
}

func TestASecretIsNoText(t *testing.T) {
	t.Parallel()
	ctx, s := context.Background(), open(t)
	ch := dm(t, s, "whatsapp", "bob", "Bob")
	raw := sealed(t, "hunter2")
	one := add(t, s, NewMessage{ID: "m1", ChatID: ch.ID, SenderID: "bob", SenderName: "Bob", Text: raw, HTML: "<b>x</b>", Timestamp: 1000, CountUnread: true})
	if _, err := s.InsertMessages(ctx, []NewMessage{{ID: "m2", ChatID: ch.ID, SenderID: "bob", SenderName: "Bob", Text: raw, Timestamp: 2000}}); err != nil {
		t.Fatal(err)
	}
	two := must[*model.Message](t)(s.GetMessage(ctx, "m2"))
	for _, m := range []*model.Message{one, two} {
		if m.Kind != model.KindSecret || m.Text != "Secret message" || m.HTML != "" || m.Secret == nil || m.Secret.Raw != raw {
			t.Errorf("%s: %+v %+v", m.ID, m, m.Secret)
		}
	}
	if c := must[*model.Chat](t)(s.GetChat(ctx, ch.ID)); c.LastMessage == nil || c.LastMessage.Text != "Secret message" {
		t.Errorf("in the list: %+v", c.LastMessage)
	}
	// Text about a secret stays text.
	if m := add(t, s, NewMessage{ID: "m3", ChatID: ch.ID, SenderID: "bob", Text: "what is atrium-secret/1/ for?", Timestamp: 3000}); m.Kind != "text" || m.Secret != nil {
		t.Errorf("talk about it: %+v", m)
	}
}

func TestSecretsFromBeforeAreFound(t *testing.T) {
	t.Parallel()
	ctx, file := context.Background(), filepath.Join(t.TempDir(), "a.db")
	s := must[*Store](t)(Open(ctx, file, nil))
	ch := dm(t, s, "whatsapp", "bob", "Bob")
	s.bg.Wait()
	raw := sealed(t, "x")
	add(t, s, NewMessage{ID: "m1", ChatID: ch.ID, SenderID: "bob", Text: "hello", Timestamp: 1000})
	add(t, s, NewMessage{ID: "m2", ChatID: ch.ID, SenderID: "bob", Text: "is atrium-secret/1/ safe?", Timestamp: 2000})
	if _, err := s.w.Exec(`UPDATE messages SET text = ? WHERE id = 'm1'`, raw); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s = must[*Store](t)(Open(ctx, file, nil))
	t.Cleanup(func() { _ = s.Close() })
	s.bg.Wait()
	if m := must[*model.Message](t)(s.GetMessage(ctx, "m1")); m.Kind != model.KindSecret || m.Text != "Secret message" || m.Secret == nil || m.Secret.Raw != raw {
		t.Errorf("not found: %+v", m)
	}
	if m := must[*model.Message](t)(s.GetMessage(ctx, "m2")); m.Kind != "text" || !strings.HasPrefix(m.Text, "is ") {
		t.Errorf("taken for a secret: %+v", m)
	}
	if n := count(t, s, `SELECT count(*) FROM messages_fts WHERE messages_fts MATCH '"atrium secret 1"'`); n != 1 {
		t.Errorf("search has %d", n)
	}
}

func TestTheNewestCardOfAPersonCounts(t *testing.T) {
	t.Parallel()
	ctx, s := context.Background(), open(t)
	ch := dm(t, s, "whatsapp", "bob", "Bob")
	old, last, mine := secret.NewKey(), secret.NewKey(), secret.NewKey()
	add(t, s, NewMessage{ID: "m1", ChatID: ch.ID, SenderID: "bob", Text: secret.Card(last.Public(), false), Timestamp: 2000})
	add(t, s, NewMessage{ID: "m2", ChatID: ch.ID, SenderID: "bob", Text: secret.Card(old.Public(), true), Timestamp: 1000})
	add(t, s, NewMessage{ID: "m3", ChatID: ch.ID, IsMe: true, Text: secret.Card(mine.Public(), true), Timestamp: 3000})
	cards := must[[]SecretKey](t)(s.SecretCards(ctx, "whatsapp"))
	if len(cards) != 1 || cards[0].Key != last.Public().String() || cards[0].Person != "bob" {
		t.Errorf("cards: %+v", cards)
	}
	if other := must[[]SecretKey](t)(s.SecretCards(ctx, "signal")); len(other) != 0 {
		t.Errorf("on another network: %+v", other)
	}
	keys, card, err := s.OwnSecretKeys(ctx, ch.ID)
	if err != nil || !card || !slices.Equal(keys, []secret.Public{mine.Public()}) {
		t.Errorf("mine: %v %v %v", keys, card, err)
	}
}
