package api_test

import (
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// The address of a file names no chat, and a browser can still have it from before.
func TestABrowserGetsNoFilesOfWhatIsLeftOut(t *testing.T) {
	t.Parallel()
	ts, srv := serveBrowsers(t)
	chats := read[struct{ Chats []model.Chat }](t, ts, "/v1/chats?filter=all").Chats
	hidden, shown := chats[0], model.Chat{}
	for _, c := range chats {
		if c.AccountID != hidden.AccountID {
			shown = c
		}
	}
	file := func(name string, in ...model.Chat) string {
		id, size, err := srv.Media.Put(strings.NewReader(name))
		if err != nil {
			t.Fatal(err)
		}
		if err = srv.Store.PutMediaMeta(t.Context(), store.MediaMeta{ID: id, Mime: "application/pdf", Name: name, Size: size}); err != nil {
			t.Fatal(err)
		}
		for _, c := range in {
			if _, err = srv.Store.InsertMessage(t.Context(), store.NewMessage{ID: name + c.ID, ChatID: c.ID, Timestamp: 1,
				Attachments: []model.Attachment{{ID: id, Kind: "file", Name: name}}}); err != nil {
				t.Fatal(err)
			}
		}
		return "/v1/media/" + id
	}
	secret, both, open := file("secret", hidden), file("both", hidden, shown), file("open", shown)
	asBrowser(t, ts, "phone", "PUT", "/v1/web/hidden", map[string]any{"ids": []string{hidden.AccountID}})
	for _, c := range []struct {
		browser, path string
		want          int
	}{
		{"phone", secret, 404}, {"phone", secret + "?w=200", 404}, {"phone", both, 200}, {"phone", open, 200},
		{"other", secret, 200},
	} {
		if code, _ := asBrowser(t, ts, c.browser, "GET", c.path, nil); code != c.want {
			t.Errorf("%s %s: %d, not %d", c.browser, c.path, code, c.want)
		}
	}
	// Nor by naming it in what is sent.
	for path, want := range map[string]bool{secret: false, open: true} {
		body := map[string]any{"media_id": strings.TrimPrefix(path, "/v1/media/"), "client_txn_id": path}
		for _, to := range []string{"/v1/ai/transcribe", "/v1/chats/" + shown.ID + "/messages"} {
			if code, out := asBrowser(t, ts, "phone", "POST", to, body); (code != 404) != want {
				t.Errorf("%s with %s: %d %s", to, path, code, out)
			}
		}
	}
	if code, _ := asBrowser(t, ts, "phone", "PUT", secret+"/poster", nil); code != 404 {
		t.Errorf("a poster: %d", code)
	}
}
