package api

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	gosync "sync"
	"time"

	"github.com/IAMichan/atrium/core/internal/calendar"
	"github.com/IAMichan/atrium/core/internal/mail"
	"github.com/IAMichan/atrium/core/internal/model"
)

// The person can also leave accounts, mailboxes and calendars out of the app on this computer
// (Engine.AppHidden). What is on another Atrium is left out there, as for a browser
// (webaccess.Client.Agree), so it does not come here at all. This file does it for what is on this
// computer itself, and for all mail, which this side puts together (mail.Both). AI agents and hands-free
// get no more than the app shows. The work of Atrium itself goes on: a mailbox that does not show is
// still read, and phones and browsers have their own choice.

// placeWaits is how long the map in the settings waits for another Atrium.
const placeWaits = 6 * time.Second

// allBoxes asks for the mailboxes with those that do not show, marked. The app needs them to keep the
// pages of web mailboxes going: one that is not there any more would lose its sign-in.
const allBoxes = "hidden"

func (s *Server) appHidden() map[string]bool {
	if s.Sync == nil || s.AlwaysOn {
		return nil
	}
	ids, _ := s.Sync.AppHidden()
	return setOf(ids)
}

// shownHere is the API for this computer without what the person left out here.
func (s *Server) shownHere(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, pattern := mux.Handler(r)
		// Only what shows things. Moving, removing and the settings know everything.
		if !remoteRoutes[pattern] && !calendarRoutes[pattern] && !mailRoutes[pattern] || ownRoutes[pattern] ||
			pattern == boxesRoute && r.URL.Query().Has(allBoxes) && !s.fromAgent(r) {
			mux.ServeHTTP(w, r)
			return
		}
		ids := s.appHidden()
		if len(ids) == 0 {
			mux.ServeHTTP(w, r)
			return
		}
		s.limitTo(&limit{all: ids}, mux, pattern, w, r)
	})
}

const boxesRoute = "GET /v1/mail/mailboxes"

type markedBox struct {
	mail.Mailbox
	Hidden bool `json:"hidden,omitempty"`
}

func (s *Server) listMailboxes(_ http.ResponseWriter, r *http.Request) (any, error) {
	list, err := s.Mail.Mailboxes(r.Context())
	if err != nil || !r.URL.Query().Has(allBoxes) || isRemote(r) {
		return list, err
	}
	hidden, out := s.appHidden(), []markedBox{}
	for _, m := range list {
		out = append(out, markedBox{m, hidden[m.ID]})
	}
	return out, nil
}

const appSession = "app" // in limitChanged: only the app on this computer has to load again

// eventHere is an event of this computer as its app may see it, and false when it may not.
func (s *Server) eventHere(ctx context.Context, typ string, data any) (any, bool) {
	if typ == limitChanged {
		by, _ := data.(map[string]string)
		return map[string]string{}, by["session"] == appSession
	}
	// Work for the window, and what is about the app or the account.
	if typ == "mail.job" || typ == "login.updated" || typ == sourceChanged || strings.HasPrefix(typ, "sync.") ||
		strings.HasPrefix(typ, "agent.") || strings.HasPrefix(typ, "handsfree.") {
		return data, true
	}
	ids := s.appHidden()
	if len(ids) == 0 {
		return data, true
	}
	out, ok, err := s.pruner(ctx, ids).prune(data)
	return out, ok && err == nil
}

type namedCalendar struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// shownPlace is what is on one Atrium, with what does not show here.
type shownPlace struct {
	ID string `json:"id"` // empty is this computer
	// Can says whether the app can leave things out of it.
	Can       bool             `json:"can"`
	Accounts  []*model.Account `json:"accounts"`
	Mailboxes []mail.Mailbox   `json:"mailboxes"`
	Calendars []namedCalendar  `json:"calendars"`
	// WebMail says whether browsers get its mail.
	WebMail bool `json:"web_mail"`
	// Keeps is what it gives to no phone or browser; missing when that cannot be chosen from here.
	Keeps *[]string `json:"keeps,omitempty"`
	// Kept is how much a computer keeps to itself.
	Kept map[string]int `json:"kept,omitempty"`
}

// syncShown says what there is on this computer and on the others that show here, for the map in the
// settings. One that does not answer is not in it.
func (s *Server) syncShown(_ http.ResponseWriter, r *http.Request) (any, error) {
	ctx := r.Context()
	ids, _ := s.Sync.AppHidden()
	here := shownPlace{Can: true, Accounts: []*model.Account{}, Mailboxes: []mail.Mailbox{}, Calendars: []namedCalendar{}, WebMail: s.webMail()}
	var err error
	if s.Store != nil {
		if here.Accounts, err = s.Store.ListAccounts(ctx); err != nil {
			return nil, err
		}
	}
	off, err := s.notForBrowsers(ctx)
	if err != nil {
		return nil, err
	}
	off = append(append([]string{}, s.Sync.WebHidden()...), off...) // never null: the map then has no choice
	slices.Sort(off)
	off = slices.Compact(off)
	here.Keeps = &off
	inCloud := []mail.Mailbox{}
	if s.Mail != nil {
		all, err := s.Mail.Mailboxes(ctx)
		if err != nil {
			return nil, err
		}
		for _, m := range all {
			if m.InCloud {
				inCloud = append(inCloud, m)
			} else {
				here.Mailboxes = append(here.Mailboxes, m)
			}
		}
	}
	if s.Calendar != nil {
		list, err := s.Calendar.Accounts(ctx)
		if err != nil {
			return nil, err
		}
		for _, c := range list {
			here.Calendars = append(here.Calendars, namedCalendar{c.ID, c.Name})
		}
	}
	ways := s.waysThere()
	found := make([]*shownPlace, len(ways))
	var wg gosync.WaitGroup
	for i, w := range ways {
		wg.Go(func() { found[i] = askShown(ctx, w) })
	}
	wg.Wait()
	places := []*shownPlace{&here}
	for _, p := range found {
		if p == nil {
			continue
		}
		if p.ID == s.shown() {
			p.Mailboxes = inCloud
		}
		places = append(places, p)
	}
	return map[string]any{"ids": ids, "places": places}, nil
}

type wayThere struct {
	id string
	to Source
}

// waysThere are the Atriums whose chats show here.
func (s *Server) waysThere() []wayThere {
	out := []wayThere{}
	if s.following() {
		out = append(out, wayThere{s.shown(), s.Source})
	}
	for _, f := range s.Sync.Beside() {
		if to := s.besideOf(f.ID); to != nil {
			out = append(out, wayThere{f.ID, to})
		}
	}
	return out
}

func askShown(ctx context.Context, w wayThere) *shownPlace {
	ctx, stop := context.WithTimeout(ctx, placeWaits)
	defer stop()
	var info struct {
		Mail      bool `json:"mail"`
		Mailboxes bool `json:"mailboxes"`
		Calendars bool `json:"calendars"`
		Hidden    struct {
			Can       bool               `json:"can"`
			Accounts  []*model.Account   `json:"accounts"`
			Mailboxes []mail.Mailbox     `json:"mailboxes"`
			Calendars []calendar.Account `json:"calendars"`
			Kept      map[string]int     `json:"kept"`
		} `json:"hidden"`
		Keeps *[]string `json:"keeps"`
	}
	p := &shownPlace{ID: w.id, Accounts: []*model.Account{}, Mailboxes: []mail.Mailbox{}, Calendars: []namedCalendar{}}
	if !askInto(ctx, w.to, "/v1/web", &info) || !askInto(ctx, w.to, "/v1/accounts", &p.Accounts) {
		return nil
	}
	p.Can, p.Keeps, p.Kept, p.WebMail = info.Hidden.Can, info.Keeps, info.Hidden.Kept, info.Mail
	p.Accounts = append(p.Accounts, info.Hidden.Accounts...)
	slices.SortStableFunc(p.Accounts, func(a, b *model.Account) int { return int(a.CreatedAt - b.CreatedAt) })
	if info.Mailboxes && askInto(ctx, w.to, boxesPath, &p.Mailboxes) {
		p.Mailboxes = append(p.Mailboxes, info.Hidden.Mailboxes...)
		p.Mailboxes = slices.DeleteFunc(p.Mailboxes, func(m mail.Mailbox) bool { return m.InCloud })
	}
	var overview struct {
		Accounts []calendar.Account `json:"accounts"`
	}
	if info.Calendars {
		askInto(ctx, w.to, "/v1/calendar", &overview)
	}
	for _, c := range append(overview.Accounts, info.Hidden.Calendars...) {
		p.Calendars = append(p.Calendars, namedCalendar{c.ID, c.Name})
	}
	slices.SortFunc(p.Calendars, func(a, b namedCalendar) int { return strings.Compare(a.Name+a.ID, b.Name+b.ID) })
	return p
}

var _, boxesPath, _ = strings.Cut(boxesRoute, " ")

func askInto(ctx context.Context, to Source, path string, out any) bool {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return false
	}
	var failed error
	rec, err := record(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { failed = to.Forward(w, r) }), r)
	return err == nil && failed == nil && rec.status == http.StatusOK && json.Unmarshal(rec.body.Bytes(), out) == nil
}

// syncSetShown chooses what the app on this computer does not show.
func (s *Server) syncSetShown(w http.ResponseWriter, r *http.Request) (any, error) {
	ids, err := hiddenIDs(w, r)
	if err != nil {
		return nil, err
	}
	if err = s.Sync.SetAppHidden(ids); err != nil {
		return nil, err
	}
	// The others hear it first, so that the app loads the right things. One that cannot be reached hears it
	// with the next connection, before anything of it shows.
	var wg gosync.WaitGroup
	ctx, stop := context.WithTimeout(r.Context(), placeWaits)
	defer stop()
	for _, to := range s.waysThere() {
		wg.Go(func() {
			if err := to.to.Agree(ctx); err != nil {
				s.Log.Warn().Err(err).Msg("Could not say what to leave out")
			}
		})
	}
	wg.Wait()
	s.Hub.Publish(limitChanged, map[string]string{"session": appSession})
	return nil, nil
}

// syncSetKept chooses what a place gives to no phone or browser: this computer when it has no id, or
// another Atrium that shows here, which keeps the choice itself.
func (s *Server) syncSetKept(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		ID  string   `json:"id"`
		IDs []string `json:"ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if in.IDs == nil {
		return nil, badRequest("Say what to leave out")
	}
	if err := checkHidden(in.IDs); err != nil {
		return nil, err
	}
	ctx, stop := context.WithTimeout(r.Context(), placeWaits)
	defer stop()
	if in.ID == "" {
		return nil, s.keepOffHere(ctx, in.IDs)
	}
	ways := s.waysThere()
	i := slices.IndexFunc(ways, func(w wayThere) bool { return w.id == in.ID })
	if i < 0 {
		return nil, badRequest("This only works while this app shows that computer")
	}
	raw, err := json.Marshal(map[string][]string{"ids": in.IDs})
	if err != nil {
		return nil, err
	}
	there, err := http.NewRequestWithContext(ctx, http.MethodPut, "/v1/web/kept", strings.NewReader(string(raw)))
	if err != nil {
		return nil, err
	}
	there.Header.Set("Content-Type", "application/json")
	var failed error
	rec, err := record(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { failed = ways[i].to.Forward(w, r) }), there)
	if err != nil {
		return nil, err
	}
	if failed != nil || rec.status == http.StatusServiceUnavailable {
		return nil, offline()
	}
	if _, err = rec.result(); err != nil {
		return nil, badRequest(err.Error())
	}
	if in.ID == s.shown() { // its mail also shows through here
		return nil, s.Source.Agree(ctx)
	}
	return nil, nil
}

func hiddenIDs(w http.ResponseWriter, r *http.Request) ([]string, error) {
	var in struct {
		IDs []string `json:"ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if in.IDs == nil {
		return nil, badRequest("Say what to leave out")
	}
	return in.IDs, checkHidden(in.IDs)
}
