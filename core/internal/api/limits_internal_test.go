package api

import (
	"net/url"
	"path/filepath"
	"slices"
	"testing"

	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/store"
)

func TestPathPartsAreThoseOfTheRouter(t *testing.T) {
	t.Parallel()
	u, err := url.Parse("https://x/v1/calendar/events/a%2Fb%20c/x")
	if err != nil {
		t.Fatal(err)
	}
	if got, want := pathParts(u), []string{"", "v1", "calendar", "events", "a/b c", "x"}; !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// When it cannot be looked up whose something is, a browser does not get it.
func TestWhatCannotBeLookedUpStaysAway(t *testing.T) {
	t.Parallel()
	st, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "test.db"), events.NewHub())
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Options: Options{Store: st}}
	p := s.pruner(t.Context(), map[string]bool{"a": true})
	if p.chat("nothing") {
		t.Error("a chat that does not exist is nobody's")
	}
	if err = st.Close(); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"chats", "messages", "contacts", "scheduled", "reminders", "media"} {
		if !p.hides(kind, "x") {
			t.Errorf("%s: shown without knowing whose it is", kind)
		}
	}
	if p.chats["x"] {
		t.Error("a failure is not an answer to keep")
	}
}
