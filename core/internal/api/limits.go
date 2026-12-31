package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/IAMichan/atrium/core/internal/calendar"
	"github.com/IAMichan/atrium/core/internal/mail"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// The person can choose which accounts, mailboxes and calendars may go to a browser. There are three
// choices, and what is in one of them stays away:
//
//   - of this Atrium, for every browser but not for the computers of the person (PUT /v1/web/kept). Only
//     the app here or on another computer can make it, so whoever gets into a browser cannot undo it.
//   - of this computer, for every browser and other computer (Engine.WebHidden). The app made that choice
//     before the one above, and can only take it back.
//   - of one browser, about its own screen (PUT /v1/web/hidden). The app on another computer does the same
//     for what it does not show. What it has itself it leaves out in limitshere.go.
//
// They are kept here and not in the page, so that search, counts and notifications follow them too.
// A request passes three checks: what it asks for (forbidden), where the services look
// (mail.Within, calendar.Within, store.Without), and what the answer has in it (prune).

const (
	browserLimits = "web_hidden" // in the core state: what each browser leaves out
	webKept       = "web_kept"   // the same: what this Atrium gives to no browser
	maxHidden     = 500
	maxBrowsers   = 50
	// limitChanged tells the browsers to load again.
	limitChanged = "web.limit"
)

type browserLimit struct {
	IDs []string `json:"ids"`
	At  int64    `json:"at"`
}

type limitBox struct {
	mu   sync.Mutex
	read bool
	by   map[string]browserLimit // by the sign-in of the browser

	kept   atomic.Pointer[[]string] // webKept, once it was read
	agreed atomic.Pointer[string]   // the Atrium that was asked what it keeps, see hearKept
}

// limit has the ids of accounts, mailboxes and calendar accounts that a browser does not get.
type limit struct {
	all  map[string]bool
	kept map[string]bool // those that this computer keeps to itself
}

type limitKey struct{}

func limitOf(ctx context.Context) *limit {
	l, _ := ctx.Value(limitKey{}).(*limit)
	return l
}

// whole is an answer that may name what is left out.
type whole struct{ v any }

func (s *Server) browserLimits(ctx context.Context) (map[string]browserLimit, error) {
	if !s.limits.read {
		raw, err := s.Store.CoreState(ctx, browserLimits)
		if err != nil {
			return nil, err
		}
		s.limits.by = map[string]browserLimit{}
		if raw != "" {
			_ = json.Unmarshal([]byte(raw), &s.limits.by)
		}
		s.limits.read = true
	}
	return s.limits.by, nil
}

func (s *Server) hiddenBy(ctx context.Context, session string) ([]string, error) {
	if session == "" || s.Store == nil {
		return nil, nil
	}
	s.limits.mu.Lock()
	defer s.limits.mu.Unlock()
	by, err := s.browserLimits(ctx)
	return by[session].IDs, err
}

// ownKept is what this Atrium does not give to who asks: a browser, or another computer.
func (s *Server) ownKept(ctx context.Context) ([]string, error) {
	ids := []string{}
	if !s.AlwaysOn && s.Sync != nil {
		ids = s.Sync.WebHidden()
	}
	if webaccess.FromComputer(ctx) {
		return ids, nil
	}
	more, err := s.notForBrowsers(ctx)
	return slices.Concat(ids, more), err
}

// keptHere is ownKept with what the Cloud gives to no browser: its mail also shows through this computer.
func (s *Server) keptHere(ctx context.Context) ([]string, error) {
	ids, err := s.ownKept(ctx)
	if err == nil && !s.AlwaysOn && s.Sync != nil && !webaccess.FromComputer(ctx) {
		ids = slices.Concat(ids, s.Sync.CloudKept(s.shown()))
	}
	return ids, err
}

func (s *Server) notForBrowsers(ctx context.Context) ([]string, error) {
	if ids := s.limits.kept.Load(); ids != nil {
		return *ids, nil
	}
	if s.Store == nil {
		return nil, nil
	}
	raw, err := s.Store.CoreState(ctx, webKept)
	if err != nil {
		return nil, err
	}
	ids := []string{}
	if raw != "" {
		_ = json.Unmarshal([]byte(raw), &ids)
	}
	s.limits.kept.CompareAndSwap(nil, &ids)
	return *s.limits.kept.Load(), nil
}

// hearKept asks the Cloud once what it keeps off browsers, before one sees its mail through here. Later it
// is heard with every new connection and when it changes.
func (s *Server) hearKept(ctx context.Context) {
	host := s.shown()
	if was := s.limits.agreed.Load(); host == "" || was != nil && *was == host {
		return
	}
	if err := s.Source.Agree(ctx); err == nil {
		s.limits.agreed.Store(&host)
	}
}

func setOf(ids []string) map[string]bool {
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out
}

// limitFor is nil for a browser that gets everything.
func (s *Server) limitFor(ctx context.Context, session string) (*limit, error) {
	own, err := s.hiddenBy(ctx, session)
	if err != nil {
		return nil, err
	}
	kept, err := s.keptHere(ctx)
	if err != nil {
		return nil, err
	}
	l := &limit{all: setOf(own), kept: setOf(kept)}
	maps.Copy(l.all, l.kept)
	if len(l.all) == 0 {
		return nil, nil
	}
	return l, nil
}

// within lets the services look only where they may. Without an answer about what there is they
// find nothing: that is better than too much.
func (s *Server) within(ctx context.Context, path string, ids map[string]bool) context.Context {
	ctx = store.Without(ctx, slices.Sorted(maps.Keys(ids)))
	if s.Mail != nil && strings.HasPrefix(path, "/v1/mail") {
		all, err := s.Mail.Mailboxes(ctx)
		allowed := []string{}
		for _, m := range all {
			if !ids[m.ID] {
				allowed = append(allowed, m.ID)
			}
		}
		if err != nil || len(allowed) < len(all) {
			ctx = mail.Within(ctx, allowed)
		}
	}
	if s.Calendar != nil && strings.HasPrefix(path, "/v1/calendar") {
		all, err := s.Calendar.Overview(ctx)
		allowed, some := []string{}, err != nil
		if err == nil {
			for _, c := range all.Calendars {
				if ids[c.AccountID] {
					some = true
				} else {
					allowed = append(allowed, c.ID)
				}
			}
		}
		if some {
			ctx = calendar.Within(ctx, allowed)
		}
	}
	return ctx
}

// limited is next for a browser, with only what that one may have.
func (s *Server) limited(next http.Handler, pattern string, w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if !s.AlwaysOn && mailRoutes[pattern] {
		s.hearKept(ctx)
	}
	l, err := s.limitFor(ctx, webaccess.Visitor(ctx))
	if err != nil {
		s.Log.Warn().Err(err).Msg("Could not see what a browser may have")
		writeError(w, http.StatusServiceUnavailable, "offline", webaccess.ErrOffline.Error())
		return
	}
	// A computer shows the mail here with its own, also to browsers that made another choice, so it
	// leaves out itself what it does not want.
	if l == nil || webRoutes[pattern] || pattern == mailThere && webaccess.FromComputer(ctx) {
		next.ServeHTTP(w, r)
		return
	}
	// These count all chats together.
	if strings.HasPrefix(pattern, "GET ") && strings.HasPrefix(r.URL.Path, "/v1/stats/years/") && s.keepsAccounts(ctx, l.kept) {
		writeError(w, http.StatusForbidden, "only_on_computer", "This only works in the Atrium app on your computer")
		return
	}
	s.limitTo(l, next, pattern, w, r)
}

// limitTo is next with only what l leaves over.
func (s *Server) limitTo(l *limit, next http.Handler, pattern string, w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if s.forbidden(ctx, l, pattern, r) {
		writeError(w, http.StatusNotFound, "not_found", "Not found")
		return
	}
	next.ServeHTTP(w, r.WithContext(context.WithValue(s.within(ctx, r.URL.Path, l.all), limitKey{}, l)))
}

func (s *Server) keepsAccounts(ctx context.Context, ids map[string]bool) bool {
	for id := range ids {
		if _, err := s.Store.GetAccount(ctx, id); err == nil {
			return true
		}
	}
	return false
}

// bodyRoutes name chats in what is sent to them.
var bodyRoutes = map[string]bool{
	"PATCH /v1/chats":                true,
	"POST /v1/messages/{id}/forward": true,
	"PUT /v1/reminders/{id}":         true,
	"PUT /v1/style":                  true,
	"POST /v1/style/check":           true,
}

// pathParts splits a path like the router does: a %2F inside an id does not start another part.
func pathParts(u *url.URL) []string {
	parts := strings.Split(u.EscapedPath(), "/")
	for i, part := range parts {
		if plain, err := url.PathUnescape(part); err == nil {
			parts[i] = plain
		}
	}
	return parts
}

// forbidden says whether a request is about something that this browser does not get.
func (s *Server) forbidden(ctx context.Context, l *limit, pattern string, r *http.Request) bool {
	p := s.pruner(ctx, l.all)
	_, path, _ := strings.Cut(pattern, " ")
	names, parts := strings.Split(path, "/"), pathParts(r.URL)
	if len(names) > 3 && len(parts) > 3 && strings.HasPrefix(names[3], "{") && p.hides(parts[2], parts[3]) {
		return true
	}
	if len(parts) > 4 && parts[2] == "mail" && parts[3] == "mailboxes" && l.all[parts[4]] ||
		len(parts) > 4 && parts[2] == "calendar" && parts[3] == "accounts" && l.all[parts[4]] {
		return true
	}
	query := r.URL.Query()
	for _, key := range []string{"chat_id", "chat_ids"} {
		for _, value := range query[key] {
			if slices.ContainsFunc(strings.Split(value, ","), p.chat) {
				return true
			}
		}
	}
	if !bodyRoutes[pattern] || r.Body == nil {
		return false
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxJSONBody+1))
	if err != nil {
		return true
	}
	r.Body = io.NopCloser(bytes.NewReader(raw))
	var in struct {
		ChatID string   `json:"chat_id"`
		IDs    []string `json:"ids"`
	}
	// Not even the start of what is no JSON may be used later.
	if json.Unmarshal(raw, &in) != nil {
		return true
	}
	return p.chat(in.ChatID) || slices.ContainsFunc(in.IDs, p.chat)
}

// pruner takes out of an answer what a browser does not get.
type pruner struct {
	ids   map[string]bool
	s     *Server
	ctx   context.Context
	chats map[string]bool // known already
}

func (s *Server) pruner(ctx context.Context, ids map[string]bool) *pruner {
	return &pruner{ids: ids, s: s, ctx: ctx, chats: map[string]bool{}}
}

// unsure: whose something is could not be looked up. It then stays away, and the next time may tell.
func unsure(err error) bool { return err != nil && !errors.Is(err, store.ErrNotFound) }

func (p *pruner) chat(id string) bool {
	if id == "" || p.s.Store == nil {
		return false
	}
	hidden, known := p.chats[id]
	if !known {
		account, err := p.s.Store.ChatAccountID(p.ctx, id)
		if unsure(err) {
			return true
		}
		hidden = err == nil && p.ids[account]
		p.chats[id] = hidden
	}
	return hidden
}

// contact: somebody who is only on accounts that are left out.
func (p *pruner) contact(id string) bool {
	c, err := p.s.Store.GetContact(p.ctx, id)
	return unsure(err) || err == nil && len(c.Identities) > 0 && !slices.ContainsFunc(c.Identities, func(i model.Identity) bool { return !p.ids[i.AccountID] })
}

// hides is about the first two parts of a path: /v1/{kind}/{id}.
func (p *pruner) hides(kind, id string) bool {
	switch kind {
	case "accounts":
		return p.ids[id]
	case "chats":
		return p.chat(id)
	case "messages":
		m, err := p.s.Store.GetMessage(p.ctx, id)
		return unsure(err) || err == nil && p.chat(m.ChatID)
	case "contacts":
		return p.contact(id)
	case "scheduled":
		m, err := p.s.Store.GetScheduled(p.ctx, id)
		return unsure(err) || err == nil && p.chat(m.ChatID)
	case "reminders":
		list, err := p.s.Store.ListReminders(p.ctx)
		return err != nil || slices.ContainsFunc(list, func(r *model.Reminder) bool { return r.ID == id && p.chat(r.ChatID) })
	case "calls":
		c, err := p.s.Backend.Calls().Get(id)
		return err == nil && p.ids[c.Info().AccountID]
	case "media":
		// The address of a file says nothing about its chat, and somebody can still have it from before.
		only, err := p.s.Store.MediaOnlyOn(p.ctx, id, p.ids)
		return err != nil || only
	}
	return false
}

// hidesFile says whether a file that a request names in its body is one that the browser does not get.
func (s *Server) hidesFile(ctx context.Context, id string) bool {
	l := limitOf(ctx)
	return l != nil && s.pruner(ctx, l.all).hides("media", id)
}

// clean gives what is left of something from JSON, and false when nothing may be left.
func (p *pruner) clean(v any) (any, bool) {
	switch v := v.(type) {
	case []any:
		kept := v[:0]
		for _, one := range v {
			if one, ok := p.clean(one); ok {
				kept = append(kept, one)
			}
		}
		return kept, true
	case map[string]any:
		for _, key := range []string{"id", "account_id", "mailbox_id", "calendar_id"} {
			if id, _ := v[key].(string); p.ids[id] {
				return nil, false
			}
		}
		if id, _ := v["chat_id"].(string); p.chat(id) {
			return nil, false
		}
		if both, _ := v["contact_ids"].([]any); slices.ContainsFunc(both, func(one any) bool { id, _ := one.(string); return p.contact(id) }) {
			return nil, false
		}
		people, _ := v["identities"].([]any)
		for key, one := range v {
			left, ok := p.clean(one)
			if ok {
				v[key] = left
			} else {
				delete(v, key)
			}
		}
		if left, _ := v["identities"].([]any); len(people) > 0 && len(left) == 0 {
			return nil, false
		}
		return v, true
	}
	return v, true
}

func (p *pruner) prune(v any) (any, bool, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, false, err
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var out any
	if err = d.Decode(&out); err != nil {
		return nil, false, err
	}
	out, ok := p.clean(out)
	return out, ok, nil
}

// answerFor is an answer as a browser may see it.
func (s *Server) answerFor(ctx context.Context, out any) (any, error) {
	if w, ok := out.(whole); ok {
		return w.v, nil
	}
	l := limitOf(ctx)
	if l == nil || out == nil {
		return out, nil
	}
	left, ok, err := s.pruner(ctx, l.all).prune(out)
	if err == nil && !ok {
		err = store.ErrNotFound
	}
	return left, err
}

// EventFor is an event as a browser may see it, and false when it may not (webaccess.Host).
func (s *Server) EventFor(ctx context.Context, session, typ string, data any) (any, bool) {
	if typ == limitChanged {
		by, _ := data.(map[string]string)
		return map[string]string{}, by["session"] == "" || by["session"] == session
	}
	if typ == voiceAsk {
		ask, _ := data.(map[string]any)
		out := maps.Clone(ask)
		delete(out, "session")
		return out, ask["session"] == "" || ask["session"] == session
	}
	l, err := s.limitFor(ctx, session)
	if err != nil {
		return nil, false
	}
	if l == nil {
		return data, true
	}
	if s.AlwaysOn && strings.HasPrefix(typ, "mail.") && webaccess.FromComputer(ctx) {
		return data, true // as with mailThere
	}
	// Pictures of who wrote, which do not say in which mailbox.
	if (typ == "mail.logo" || typ == "mail.photo") && len(l.kept) > 0 && mail.Limited(s.within(ctx, "/v1/mail", l.kept)) {
		return nil, false
	}
	out, ok, err := s.pruner(ctx, l.all).prune(data)
	return out, ok && err == nil
}

// HiddenFrom says whether notifications about an account, mailbox or calendar account stay away from a
// browser. When that is not known, they do.
func (s *Server) HiddenFrom(ctx context.Context, session, id string) bool {
	l, err := s.limitFor(ctx, session)
	return err != nil || l != nil && l.all[id]
}

func checkHidden(ids []string) error {
	if len(ids) > maxHidden || slices.ContainsFunc(ids, func(id string) bool { return id == "" || len(id) > 300 }) {
		return badRequest("That is too much at once")
	}
	return nil
}

// setHidden is the choice of one browser about its own screen.
func (s *Server) setHidden(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		IDs []string `json:"ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if err := checkHidden(in.IDs); err != nil {
		return nil, err
	}
	session := webaccess.Visitor(r.Context())
	if session == "" {
		return nil, &apiError{http.StatusNotFound, "not_found", "This Atrium cannot do that"}
	}
	s.limits.mu.Lock()
	defer s.limits.mu.Unlock()
	now, err := s.browserLimits(r.Context())
	if err != nil {
		return nil, err
	}
	if maps.Equal(setOf(now[session].IDs), setOf(in.IDs)) {
		return nil, nil // the windows do not have to load again
	}
	next := maps.Clone(now)
	if len(in.IDs) == 0 {
		delete(next, session)
	} else {
		next[session] = browserLimit{in.IDs, time.Now().UnixMilli()}
	}
	for len(next) > maxBrowsers {
		oldest := session
		for id, one := range next {
			if one.At < next[oldest].At {
				oldest = id
			}
		}
		delete(next, oldest)
	}
	raw, err := json.Marshal(next)
	if err != nil {
		return nil, err
	}
	if err = s.Store.SetCoreState(r.Context(), browserLimits, string(raw)); err != nil {
		return nil, err
	}
	s.limits.by = next
	s.Hub.Publish(limitChanged, map[string]string{"session": session})
	return nil, nil
}

// setKept chooses what of this Atrium no phone or browser gets.
func (s *Server) setKept(w http.ResponseWriter, r *http.Request) (any, error) {
	if s.Store == nil {
		return nil, &apiError{http.StatusNotFound, "not_found", "This Atrium cannot do that"}
	}
	if !webaccess.FromComputer(r.Context()) {
		return nil, &apiError{http.StatusForbidden, "only_on_computer", "This only works in the Atrium app on your computer"}
	}
	var in struct {
		IDs []string `json:"ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if err := checkHidden(in.IDs); err != nil {
		return nil, err
	}
	return nil, s.keepOff(r.Context(), in.IDs)
}

func (s *Server) keepOff(ctx context.Context, ids []string) error {
	ids = append([]string{}, slices.Compact(slices.Sorted(slices.Values(ids)))...)
	raw, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	s.limits.mu.Lock()
	defer s.limits.mu.Unlock()
	if err = s.Store.SetCoreState(ctx, webKept, string(raw)); err != nil {
		return err
	}
	s.limits.kept.Store(&ids)
	s.Hub.Publish(limitChanged, map[string]string{})
	return nil
}

// keepOffHere is the choice of the app here, which also takes back what no other computer got.
func (s *Server) keepOffHere(ctx context.Context, ids []string) error {
	if s.Store == nil {
		return badRequest("This Atrium cannot do that")
	}
	if err := s.keepOff(ctx, ids); err != nil {
		return err
	}
	was := s.Sync.WebHidden()
	still := slices.DeleteFunc(slices.Clone(was), func(id string) bool { return !slices.Contains(ids, id) })
	if len(still) == len(was) {
		return nil
	}
	if err := s.Sync.SetWebHidden(still); err != nil {
		return err
	}
	s.Hub.Publish(limitChanged, map[string]string{})
	return nil
}

// browserChoice says what this browser leaves out here, so that it can take it back, and how much this
// computer keeps to itself. Of that it only gets the number.
func (s *Server) browserChoice(ctx context.Context) (map[string]any, error) {
	session := webaccess.Visitor(ctx)
	own, err := s.hiddenBy(ctx, session)
	if err != nil {
		return nil, err
	}
	mine, err := s.ownKept(ctx)
	if err != nil {
		return nil, err
	}
	all, err := s.keptHere(ctx)
	if err != nil {
		return nil, err
	}
	here, kept, hidden := setOf(mine), setOf(all), setOf(own)
	accounts, boxes, calendars := []*model.Account{}, []mail.Mailbox{}, []calendar.Account{}
	count := map[string]int{"chats": 0, "mail": 0, "calendars": 0}
	if len(kept)+len(hidden) > 0 {
		sort := func(kind, id string) bool {
			if here[id] {
				count[kind]++
			}
			return hidden[id] && !kept[id]
		}
		all, err := s.Store.ListAccounts(ctx)
		if err != nil {
			return nil, err
		}
		for _, a := range all {
			if sort("chats", a.ID) {
				accounts = append(accounts, a)
			}
		}
		if s.webMail() {
			list, err := s.Mail.Mailboxes(ctx)
			if err != nil {
				return nil, err
			}
			for _, m := range list {
				if sort("mail", m.ID) {
					boxes = append(boxes, m)
				}
			}
		}
		if s.Calendar != nil {
			list, err := s.Calendar.Accounts(ctx)
			if err != nil {
				return nil, err
			}
			for _, c := range list {
				if sort("calendars", c.ID) {
					calendars = append(calendars, c)
				}
			}
		}
	}
	if own == nil {
		own = []string{}
	}
	return map[string]any{"can": session != "", "ids": own, "accounts": accounts, "mailboxes": boxes, "calendars": calendars, "kept": count}, nil
}
