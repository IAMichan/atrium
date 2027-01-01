package api

import (
	"net/http"

	"golang.org/x/sync/errgroup"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// bootstrap returns the first screen of chats along with accounts, referenced contacts and labels
// in one round-trip, running the independent SQLite reads in parallel across the reader pool.
func (s *Server) bootstrap(_ http.ResponseWriter, r *http.Request) (any, error) {
	limit := queryInt(r, "limit")
	if limit <= 0 {
		limit = 100
	}
	ctx := r.Context()
	var (
		accounts []*model.Account
		chats    []*model.Chat
		next     string
		contacts []*model.Contact
		labels   []*model.Label
	)
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error {
		var err error
		accounts, err = s.Store.ListAccounts(gctx)
		return err
	})
	g.Go(func() error {
		var err error
		chats, next, err = s.Store.ListChats(gctx, store.ChatFilter{Filter: "inbox", Limit: limit})
		if err != nil {
			return err
		}
		seen := make(map[string]struct{}, len(chats))
		ids := make([]string, 0, len(chats))
		for _, c := range chats {
			if c.ContactID == "" {
				continue
			}
			if _, ok := seen[c.ContactID]; ok {
				continue
			}
			seen[c.ContactID] = struct{}{}
			ids = append(ids, c.ContactID)
		}
		contacts, err = s.Store.ContactsByIDs(gctx, ids)
		return err
	})
	g.Go(func() error {
		var err error
		labels, err = s.Store.ListLabels(gctx)
		return err
	})
	if err := g.Wait(); err != nil {
		return nil, err
	}
	out := map[string]any{
		"accounts":         accounts,
		"chats":            chats,
		"contacts":         contacts,
		"contacts_partial": true,
		"labels":           labels,
	}
	if next != "" {
		out["next_cursor"] = next
	}
	return out, nil
}
