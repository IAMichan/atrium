package store

import (
	"context"
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestRemoveForwardHeaders(t *testing.T) {
	ctx := context.Background()
	s := open(t)
	c := dm(t, s, "whatsapp", "bob", "Bob")
	const captioned = forwardHeaderHTML + "On the <b>beach</b></blockquote>"
	for _, tc := range []struct {
		id, before, text, html string
		want, wantHTML         string
		edited                 bool
	}{
		{id: "photo", text: forwardHeader, html: forwardHeader},
		{id: "lost", before: "At sea", text: forwardHeader, html: forwardHeader, want: "At sea"},
		{id: "caption", before: "On the beach", text: forwardHeader + "\nOn the beach", html: captioned, want: "On the beach", wantHTML: "On the <b>beach</b>"},
		{id: "changed", before: "On the bench", text: forwardHeader + "\nOn the beach", html: captioned, want: "On the beach", wantHTML: "On the <b>beach</b>", edited: true},
		{id: "typed", before: "Hi", text: forwardHeader, want: forwardHeader, edited: true},
	} {
		must[*model.Message](t)(s.InsertMessage(ctx, NewMessage{ID: tc.id, ChatID: c.ID, SenderID: "bob", SenderName: "Bob", Timestamp: 1, Text: tc.before, Forwarded: &model.Forwarded{From: "Ann"}}))
		must[*model.Message](t)(s.EditMessage(ctx, tc.id, tc.text, tc.html, 5))
		n := must[int](t)(s.RemoveForwardHeaders(ctx, "whatsapp"))
		if (n == 1) != (tc.id != "typed") {
			t.Errorf("%s: fixed %d", tc.id, n)
		}
		m := must[*model.Message](t)(s.GetMessage(ctx, tc.id))
		if m.Text != tc.want || m.HTML != tc.wantHTML || (m.EditedAt != 0) != tc.edited || m.Forwarded == nil || m.Forwarded.From != "Ann" {
			t.Errorf("%s: got %+v", tc.id, m)
		}
	}
}
