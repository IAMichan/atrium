package store

import (
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestALockedChatStaysOutOfWhatShowsEverything(t *testing.T) {
	s, ctx := open(t), t.Context()
	bob, eve := dm(t, s, "whatsapp", "bob", "Bob"), dm(t, s, "whatsapp", "eve", "Eve")
	for i, c := range []*model.Chat{bob, eve} {
		add(t, s, NewMessage{ID: c.ID, ChatID: c.ID, SenderID: "x", Text: "secret https://example.com", Timestamp: int64(1000 + i), Kind: "media", Attachments: []model.Attachment{{ID: c.ID, Kind: "file", Name: "a.pdf"}}})
		must[*model.Message](t)(s.SetBookmark(ctx, c.ID, true))
	}
	yes, no := true, false
	if c := must[*model.Chat](t)(s.PatchChat(ctx, bob.ID, ChatPatch{Locked: &yes})); !c.Locked {
		t.Fatal("not locked")
	}
	files := SharedQuery{Kind: SharedFiles}
	shown := func() (n [4]int) {
		chats, _, err := s.ListChats(ctx, ChatFilter{Filter: "all", Unlocked: true})
		if err != nil {
			t.Fatal(err)
		}
		msgs, _, err := s.Shared(ctx, files)
		if err != nil {
			t.Fatal(err)
		}
		return [4]int{len(chats), len(msgs), len(must[[]*model.Message](t)(s.SearchMessages(ctx, ParseSearch("secret")))), must[SharedCounts](t)(s.CountShared(ctx, files)).Files}
	}
	if got := shown(); got != [4]int{1, 1, 1, 1} {
		t.Errorf("chats, files, hits and counted files: %v", got)
	}
	files.ChatIDs = []string{bob.ID}
	if got := must[SharedCounts](t)(s.CountShared(ctx, files)); got != (SharedCounts{Files: 1, Links: 1}) {
		t.Errorf("in the chat itself: %+v", got)
	}
	files.ChatIDs = nil
	if chats, _, _ := s.ListChats(ctx, ChatFilter{Filter: "all"}); len(chats) != 2 {
		t.Errorf("the app itself gets %d chats", len(chats))
	}
	must[*model.Chat](t)(s.PatchChat(ctx, bob.ID, ChatPatch{Locked: &no}))
	if got := shown(); got != [4]int{2, 2, 2, 2} {
		t.Errorf("after opening it: %v", got)
	}
}
