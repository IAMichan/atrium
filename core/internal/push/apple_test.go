package push

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"math/rand/v2"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

const appAddress = "apple:0123456789abcdef0123456789abcdef"

func TestTheAppOnAnIPhone(t *testing.T) { synctest.Test(t, testTheAppOnAnIPhone) }

func testTheAppOnAnIPhone(t *testing.T) {
	w := start(t)
	// Noise does not get smaller, so the face takes all the room that there is.
	face := image.NewRGBA(image.Rect(0, 0, 200, 200))
	for i := range 200 * 200 {
		face.Set(i%200, i/200, color.RGBA{uint8(rand.IntN(256)), uint8(rand.IntN(256)), uint8(rand.IntN(256)), 255})
	}
	var file bytes.Buffer
	if err := png.Encode(&file, face); err != nil {
		t.Fatal(err)
	}
	w.Photo = func(string) ([]byte, error) { return file.Bytes(), nil }
	status, topics := http.StatusOK, []string{}
	w.Apple = func(_ context.Context, id string, m proto.AppleMessage) (int, error) {
		if "apple:"+id != appAddress || m.TTL != int(keep.Seconds()) || len(m.Data) > proto.MaxAppleMessage {
			t.Errorf("%s got %d bytes for %d s", id, len(m.Data), m.TTL)
		}
		w.phone.mu.Lock()
		defer w.phone.mu.Unlock()
		topics = append(topics, m.Topic)
		if status == http.StatusOK {
			w.phone.got = append(w.phone.got, w.phone.open(m.Data))
			if n := w.phone.got[len(w.phone.got)-1]; n.Read != m.Quiet {
				t.Errorf("quiet is %v for %+v", m.Quiet, n)
			}
		}
		return status, nil
	}
	d := w.phone.device("phone", true)
	d.Endpoint, d.Reads = appAddress, true
	w.add(d)

	w.says(strings.Repeat("long ", 2000))
	time.Sleep(time.Second)
	synctest.Wait()
	got := w.phone.notes()
	if len(got) != 1 || !strings.HasPrefix(got[0].Body, "Bob: long") || got[0].Batch == 0 || w.phone.asked != 0 {
		t.Fatalf("got %+v, and %d went to a push service", got, w.phone.asked)
	}
	if len(topics[0]) != 32 || strings.Contains(topics[0], w.bob.ID) {
		t.Errorf("the topic is %q", topics[0])
	}

	// A read goes at once, and comes with the next one too: Apple may hold back what shows nothing.
	batch := got[0].Batch
	if _, err := w.Store.MarkChatRead(context.Background(), w.bob.ID); err != nil {
		t.Fatal(err)
	}
	w.Read(w.bob.ID)
	time.Sleep(time.Second)
	synctest.Wait()
	if got = w.phone.notes(); len(got) != 2 || !got[1].Read || got[1].Batch != batch {
		t.Fatalf("a read gave %+v", got)
	}
	w.says("again")
	time.Sleep(time.Second)
	synctest.Wait()
	if got = w.phone.notes(); len(got) != 3 || len(got[2].Cleared) != 1 || got[2].Cleared[0] != batch {
		t.Fatalf("got %+v", got)
	}

	status = http.StatusNotFound // the app was removed
	w.says("gone")
	time.Sleep(time.Second)
	synctest.Wait()
	if d, err := w.Has(context.Background(), appAddress); d != nil || err != nil {
		t.Errorf("still there: %+v %v", d, err)
	}
}

func TestAnAddressOfTheApp(t *testing.T) {
	d := newPhone(t).device("phone", true)
	for _, wrong := range []string{"apple:", "apple:short", "apple://web.push.apple.com/0123456789abcdef", "apple:0123456789abcdef/../../account", "Apple:0123456789abcdef0123"} {
		d.Endpoint = wrong
		if _, err := d.check(); err == nil {
			t.Errorf("%s may be used", wrong)
		}
	}
	d.Endpoint, d.Reads = appAddress, true
	if _, err := d.check(); err != nil || !d.showsPictures() || !d.takesReads() {
		t.Error(err, d.showsPictures(), d.takesReads())
	}
}
