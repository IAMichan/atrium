package handsfree

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

type scopeKey struct{}

// someChats is a Reader that leaves chat "a" out for who has a scope.
type someChats struct{ Reader }

func (someChats) GetChat(ctx context.Context, id string) (*model.Chat, error) {
	if id == "a" && ctx.Value(scopeKey{}) != nil {
		return nil, store.ErrNotFound
	}
	return &model.Chat{ID: id, Title: "Chat " + id, UnreadCount: 1}, nil
}

func (r someChats) ListChats(ctx context.Context, _ store.ChatFilter) ([]*model.Chat, string, error) {
	var out []*model.Chat
	for _, id := range []string{"a", "b"} {
		if c, err := r.GetChat(ctx, id); err == nil {
			out = append(out, c)
		}
	}
	return out, "", nil
}

func TestNewsStaysWithWhoMayHaveIt(t *testing.T) {
	s, err := New(Options{Dir: t.TempDir(), Faster: 1000})
	if err != nil {
		t.Fatal(err)
	}
	s.Use(Reach{Chats: someChats{}, Scope: func(ctx context.Context) string { v, _ := ctx.Value(scopeKey{}).(string); return v }})
	at := time.Now().UnixMilli()
	for i, kind := range []string{"message", "reminder", "failed"} {
		s.news = append(s.news, &Announcement{ID: int64(i + 1), Kind: kind, Say: kind, ChatID: "a", At: at, focus: focus{chat: "a"}, rest: "more"})
	}
	s.news = append(s.news, &Announcement{ID: 4, Kind: "reminder", Say: "of b", ChatID: "b", At: at})
	ids := func(list []*Announcement) (out []int64) {
		for _, a := range list {
			out = append(out, a.ID)
		}
		return out
	}

	all, some := t.Context(), context.WithValue(t.Context(), scopeKey{}, "not a")
	ss := s.session("not a", "phone")
	for id := range int64(3) {
		if s.heard(some, ss, id+1); ss.last != "" || ss.rest != "" || ss.focus.chat != "" {
			t.Errorf("%d became what the conversation is about: %q", id+1, ss.last)
		}
	}
	for _, a := range s.news[:3] {
		if s.current(some, a) {
			t.Errorf("a %s is told", a.Kind)
		}
	}
	if got := ids(s.claim(some)); !slices.Equal(got, []int64{4}) {
		t.Errorf("the one with less heard %v", got)
	}
	// It is still there for who may hear it, once.
	if got := ids(s.claim(all)); !slices.Equal(got, []int64{1, 2, 3}) {
		t.Errorf("the one with everything heard %v", got)
	}
	if got := s.claim(all); len(got) > 0 {
		t.Errorf("told twice: %v", ids(got))
	}

	for ctx, want := range map[context.Context]int{all: 2, some: 1} {
		for range 2 { // the second time it is remembered
			if list, err := s.people(ctx); err != nil || len(list) != want {
				t.Errorf("got %d people, want %d (%v)", len(list), want, err)
			}
		}
	}
	if s.session("", "phone") == ss || s.session("not a", "phone") != ss {
		t.Error("the conversation goes on with another scope")
	}
}
