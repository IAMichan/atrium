package store

import (
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestMediaOnlyOn(t *testing.T) {
	s, ctx := open(t), t.Context()
	secret, seen := dm(t, s, "whatsapp", "1", "Ann"), dm(t, s, "telegram", "2", "Bob")
	file := func(ids ...string) (out []model.Attachment) {
		for _, id := range ids {
			out = append(out, model.Attachment{ID: id, Kind: "image"})
		}
		return out
	}
	add(t, s, NewMessage{ID: "m1", ChatID: secret.ID, Timestamp: 10, Attachments: file("photo-secret", "photo-both")})
	add(t, s, NewMessage{ID: "m2", ChatID: seen.ID, Timestamp: 20, Attachments: file("photo-seen", "photo-both")})
	add(t, s, NewMessage{ID: "m3", ChatID: secret.ID, Timestamp: 30, Text: "https://example.com"})
	add(t, s, NewMessage{ID: "m4", ChatID: secret.ID, Timestamp: 40, Attachments: file("photo-gone")})
	if err := s.SetPreviews(ctx, "m3", []model.LinkPreview{{URL: "https://example.com", ImageURL: model.MediaURL("preview-secret")}}); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`UPDATE accounts SET avatar = 'account-secret' WHERE id = 'a-whatsapp'`,
		`UPDATE chats SET avatar = 'chat-secret' WHERE account_id = 'a-whatsapp'`,
		`UPDATE identities SET avatar = 'person-secret' WHERE account_id = 'a-whatsapp'`,
		`UPDATE contacts SET avatar = 'contact-secret' WHERE id = (SELECT contact_id FROM identities WHERE account_id = 'a-whatsapp')`,
		`UPDATE messages SET attachments = '[]' WHERE id = 'm4'`,
		`INSERT INTO deleted_messages (message_id, sealed, media, deleted_at) VALUES ('m4', x'00', '["photo-gone"]', 1)`,
		`INSERT INTO reactions (event_id, message_id, chat_id, sender_id, key) SELECT 'r1', id, chat_id, 'x', 'emoji:emoji-secret:wave' FROM messages WHERE id = 'm1'`,
	} {
		if _, err := s.w.ExecContext(ctx, q); err != nil {
			t.Fatal(q, err)
		}
	}
	for id, want := range map[string]bool{
		"photo-secret": true, "preview-secret": true, "photo-gone": true, "emoji-secret": true,
		"account-secret": true, "chat-secret": true, "person-secret": true, "contact-secret": true,
		"photo-both": false, "photo-seen": false, "nowhere": false,
	} {
		if got, err := s.MediaOnlyOn(ctx, id, map[string]bool{"a-whatsapp": true}); err != nil || got != want {
			t.Errorf("%s: %v %v", id, got, err)
		}
	}
}
