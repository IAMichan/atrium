package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"image"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

func TestThePhotoThatSomebodySent(t *testing.T) { synctest.Test(t, testThePhotoThatSomebodySent) }

func testThePhotoThatSomebodySent(t *testing.T) {
	w := start(t)
	var file bytes.Buffer
	if err := png.Encode(&file, image.NewRGBA(image.Rect(0, 0, 900, 1800))); err != nil {
		t.Fatal(err)
	}
	w.Photo = func(id string) ([]byte, error) {
		if !strings.HasPrefix(id, "beach") {
			return nil, store.ErrNotFound
		}
		return file.Bytes(), nil
	}
	var left [][]byte
	w.Leave = func(_ context.Context, sealed []byte) (string, error) {
		left = append(left, sealed)
		return "place", nil
	}
	send := func(id, kind string) {
		t.Helper()
		if _, err := w.Store.InsertMessage(context.Background(), store.NewMessage{
			ID: id, ChatID: w.bob.ID, SenderID: "bob", SenderName: "Bob", CountUnread: true,
			Attachments: []model.Attachment{{ID: id, Kind: kind}},
		}); err != nil {
			t.Fatal(err)
		}
	}
	w.add(w.phone.device("phone", false))
	send("beach", "image")
	w.expect(note{Title: "Friends · WhatsApp", Body: "New message", Chat: w.bob.ID, Message: "beach", Network: "whatsapp"})
	if len(left) > 0 {
		t.Fatal("a photo left for a browser that shows no text")
	}

	// It goes with its own message, not with the text after it.
	w.add(w.phone.device("phone", true))
	send("beach2", "image")
	w.says("Look!")
	for end := time.Now().Add(10 * time.Second); len(w.phone.notes()) < 2; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("nothing came")
		}
	}
	got := w.phone.notes()[0]
	if text := w.phone.notes()[1]; text.Photo != "" {
		t.Errorf("got %+v", text)
	}
	place, key, _ := strings.Cut(got.Photo, ".")
	if place != "place" || len(left) != 1 {
		t.Fatalf("got %+v, %d left", got, len(left))
	}
	block, err := aes.NewCipher(raw(t, key))
	if err != nil {
		t.Fatal(err)
	}
	gcm, _ := cipher.NewGCM(block)
	plain, err := gcm.Open(nil, left[0][:12], left[0][12:], nil)
	if err != nil {
		t.Fatal(err)
	}
	if size, err := jpeg.DecodeConfig(bytes.NewReader(plain)); err != nil || size.Width != 360 || size.Height != 720 {
		t.Errorf("%+v %v", size, err)
	}
}

func TestSlowPicturesDoNotHoldUpTheChat(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		w := start(t)
		w.add(w.phone.device("phone", true))
		var file bytes.Buffer
		if err := png.Encode(&file, image.NewRGBA(image.Rect(0, 0, 16, 16))); err != nil {
			t.Fatal(err)
		}
		w.Photo = func(string) ([]byte, error) { return file.Bytes(), nil }
		uploads := 0
		w.Leave = func(ctx context.Context, _ []byte) (string, error) {
			uploads++
			<-ctx.Done()
			return "", ctx.Err()
		}
		resume := w.hold()
		for _, id := range []string{"first", "second"} {
			if _, err := w.Store.InsertMessage(t.Context(), store.NewMessage{
				ID: id, ChatID: w.bob.ID, SenderID: "bob", SenderName: "Bob", CountUnread: true,
				Attachments: []model.Attachment{{ID: id, Kind: "image"}},
			}); err != nil {
				t.Fatal(err)
			}
		}
		w.says("Look!")
		resume()
		time.Sleep(550 * time.Millisecond)
		synctest.Wait()
		got := w.phone.notes()
		if uploads != 1 || len(got) != 3 || got[0].Message != "first" || got[1].Message != "second" ||
			got[0].Photo != "" || got[1].Photo != "" || got[2].Body != "Bob: Look!" {
			t.Fatalf("after 550 ms got %+v, %d uploads", got, uploads)
		}
	})
}

func TestWhichPhoto(t *testing.T) {
	msg := func(kind, url, state string) *model.Message {
		return &model.Message{Attachments: []model.Attachment{{Kind: kind, URL: url, State: state}}}
	}
	once := msg("image", "/v1/media/once", "")
	once.Kind = model.KindViewOnce
	for want, list := range map[string][]*model.Message{
		"":    {once, msg("file", "/v1/media/file", ""), msg("image", "", model.MediaOnDemand), {}},
		"new": {msg("sticker", "/v1/media/new", ""), msg("image", "/v1/media/new", "")},
	} {
		for _, m := range list {
			if got := pictureID(m); got != want {
				t.Errorf("got %q, want %q", got, want)
			}
		}
	}
	for address, want := range map[string]bool{
		"https://fcm.googleapis.com/a": true, "https://wns2-am3p.notify.windows.com/a": true,
		"https://web.push.apple.com/a": false, "https://updates.push.services.mozilla.com/a": false,
	} {
		d := newPhone(t).device("phone", true)
		d.Endpoint = address
		if d.showsPictures() != want {
			t.Error(address)
		}
	}
}
