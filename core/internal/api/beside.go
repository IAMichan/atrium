package api

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/IAMichan/atrium/core/internal/sync"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// The app can show the chats of more computers of the account at once. Each one stays where it is: the
// app asks this core with ?at=<device id> on the same routes, this passes it on over a connection of
// its own, and api/both.ts in the app puts the answers in one list.

// A browser cannot ask it: it connects to each computer itself.
func asksBeside(r *http.Request) bool { return !isRemote(r) && r.URL.Query().Has("at") }

// besideOf is nil for a computer that the person did not choose.
func (s *Server) besideOf(id string) Source {
	if s.Sync == nil || s.Beside == nil || !slices.ContainsFunc(s.Sync.Beside(), func(f sync.Follow) bool { return f.ID == id }) {
		return nil
	}
	return s.Beside(id)
}

const streamRoute = "GET /v1/stream"

// withBeside sends what is asked of such a computer to it. The rest goes to next, but a file that is
// not there can be on one of them: its address does not say where it is.
func (s *Server) withBeside(mux *http.ServeMux, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, pattern := mux.Handler(r)
		if !asksBeside(r) {
			if pattern == mediaRoute && s.Sync != nil && len(s.Sync.Beside()) > 0 {
				s.mediaAnywhere(w, r, next)
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		if pattern == streamRoute {
			mux.ServeHTTP(w, r)
			return
		}
		if !opensThere(pattern) {
			writeError(w, http.StatusNotFound, "not_found", "Not found")
			return
		}
		to := s.besideOf(r.URL.Query().Get("at"))
		if to == nil {
			writeError(w, http.StatusServiceUnavailable, "offline", webaccess.ErrOffline.Error())
			return
		}
		passTo(to, w, r)
	})
}

func passTo(to Source, w http.ResponseWriter, r *http.Request) {
	there := r.Clone(r.Context())
	q := there.URL.Query()
	q.Del("at")
	there.URL.RawQuery = q.Encode()
	switch err := to.Forward(&checked{ResponseWriter: w, media: strings.HasPrefix(r.URL.Path, "/v1/media/")}, there); {
	case err == nil:
	case errors.Is(err, context.Canceled):
		cancelled(w)
	default:
		writeError(w, http.StatusServiceUnavailable, "offline", webaccess.ErrOffline.Error())
	}
}

func (s *Server) mediaAnywhere(w http.ResponseWriter, r *http.Request, next http.Handler) {
	first := &found{ResponseWriter: w, head: http.Header{}}
	if next.ServeHTTP(first, r); !first.missed {
		return
	}
	for _, f := range s.Sync.Beside() {
		if to := s.besideOf(f.ID); to != nil {
			one := &found{ResponseWriter: w, head: http.Header{}, offline: true}
			if passTo(to, one, r); !one.missed {
				return
			}
		}
	}
	writeError(w, http.StatusNotFound, "not_found", "Not found")
}

// found keeps an answer back that says that a file is not there, so that another one can be tried.
type found struct {
	http.ResponseWriter
	head            http.Header
	offline         bool // no connection counts as not there
	started, missed bool
}

// Unwrap is for http.ResponseController.
func (f *found) Unwrap() http.ResponseWriter { return f.ResponseWriter }

func (f *found) Header() http.Header { return f.head }

func (f *found) WriteHeader(status int) {
	if f.started || f.missed {
		return
	}
	if status == http.StatusNotFound || f.offline && status == http.StatusServiceUnavailable {
		f.missed = true
		return
	}
	f.started = true
	maps.Copy(f.ResponseWriter.Header(), f.head)
	f.ResponseWriter.WriteHeader(status)
}

func (f *found) Write(b []byte) (int, error) {
	if f.WriteHeader(http.StatusOK); f.missed {
		return len(b), nil
	}
	return f.ResponseWriter.Write(b)
}

// besideStream has the changes of the chats of one such computer.
func (s *Server) besideStream(w http.ResponseWriter, r *http.Request) {
	to := s.besideOf(r.URL.Query().Get("at"))
	if to == nil || to.Reach(r.Context()) != nil {
		writeError(w, http.StatusServiceUnavailable, "offline", webaccess.ErrOffline.Error())
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}) // guard checked the Origin
	if err != nil {
		return
	}
	defer func() { _ = conn.CloseNow() }()
	ctx, cancel := context.WithCancel(conn.CloseRead(r.Context()))
	defer cancel()
	go func() {
		defer cancel()
		ping := time.NewTicker(pingInterval)
		defer ping.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ping.C:
				pctx, done := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Ping(pctx)
				done()
				if err != nil {
					return
				}
			}
		}
	}()
	since, _ := strconv.ParseUint(r.URL.Query().Get("since"), 10, 64)
	_ = to.Listen(ctx, since, func(e webaccess.Event) error {
		if localEvent(e.Type) {
			return nil // about that computer itself
		}
		raw, err := json.Marshal(e)
		if err != nil {
			return err
		}
		wctx, done := context.WithTimeout(ctx, 10*time.Second)
		defer done()
		return conn.Write(wctx, websocket.MessageText, raw)
	})
}

// syncSetBeside chooses the computers whose chats show beside the others. One that is off now can stay.
func (s *Server) syncSetBeside(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		IDs []string `json:"ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if in.IDs == nil || s.Source == nil || s.Beside == nil {
		return nil, badRequest("Say whose chats to show")
	}
	was := s.Sync.Beside()
	names := map[string]string{}
	for _, f := range was {
		names[f.ID] = f.Name
	}
	if f := s.Sync.Following(); f != nil {
		names[f.ID] = f.Name
	}
	if slices.ContainsFunc(in.IDs, func(id string) bool { return names[id] == "" }) {
		all, err := s.Source.Sources(r.Context())
		if err != nil {
			return nil, syncErr(err)
		}
		for _, c := range all {
			names[c.ID] = c.Name
		}
	}
	next, seen := []sync.Follow{}, map[string]bool{}
	for _, id := range in.IDs {
		name, known := names[id]
		if !known {
			return nil, badRequest(webaccess.ErrOffline.Error())
		}
		if !seen[id] {
			seen[id] = true
			next = append(next, sync.Follow{ID: id, Name: name})
		}
	}
	if len(next) > sync.MaxBeside {
		return nil, badRequest("That is too much at once")
	}
	if err := s.Sync.SetBeside(next); err != nil {
		return nil, err
	}
	if !slices.Equal(was, s.Sync.Beside()) {
		s.Hub.Publish(sourceChanged, nil)
	}
	return s.Sync.Status(r.Context()), nil
}
