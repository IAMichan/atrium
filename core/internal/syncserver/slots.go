package syncserver

import (
	"cmp"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"
)

// Large requests and answers are in memory whole. Only so many get a place at a time, in all and for
// one account; the others wait a moment. A request first comes in (receive) and then takes a place, so
// whoever sends slowly keeps nobody else from one.
const (
	slotsAll  = 24
	slotsUser = 4
	slotWait  = 15 * time.Second
	slotRead  = time.Minute // to take a large answer in
	heavyFrom = 64 << 10    // what is smaller needs no place

	bodiesAll  = 96 << 20 // bytes of requests that are not handled yet
	bodiesUser = 17 << 20 // two of the largest
	bodyPart   = 64 << 10 // a request takes this much at a time, so it holds only what was really sent
	bodyTime   = time.Minute
	partTime   = 15 * time.Second // the longest that a part may take
)

// slots hands out places, or bytes. For one account most is each.
type slots struct {
	most, each int

	mu    sync.Mutex
	all   int
	of    map[string]int
	freed chan struct{} // closed when a place comes free
}

func newSlots() *slots  { return slotsOf(slotsAll, slotsUser) }
func newBodies() *slots { return slotsOf(bodiesAll, bodiesUser) }

func slotsOf(most, each int) *slots {
	return &slots{most: most, each: each, of: map[string]int{}, freed: make(chan struct{})}
}

// take waits for a place. The caller must call the returned func when done.
func (s *slots) take(ctx context.Context, user string, wait time.Duration) (func(), error) {
	return s.takeN(ctx, user, 1, wait)
}

func (s *slots) takeN(ctx context.Context, user string, n int, wait time.Duration) (func(), error) {
	late := time.NewTimer(wait)
	defer late.Stop()
	for {
		s.mu.Lock()
		if s.all+n <= s.most && s.of[user]+n <= s.each {
			s.all += n
			s.of[user] += n
			s.mu.Unlock()
			return sync.OnceFunc(func() { s.give(user, n) }), nil
		}
		freed := s.freed
		s.mu.Unlock()
		select {
		case <-freed:
		case <-late.C:
			return nil, &apiErr{503, "busy", "The sync server is busy. Try again in a moment."}
		case <-ctx.Done():
			return nil, context.Canceled
		}
	}
}

func (s *slots) give(user string, n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.all -= n
	if s.of[user] -= n; s.of[user] == 0 {
		delete(s.of, user)
	}
	close(s.freed)
	s.freed = make(chan struct{})
}

// held is an answer that keeps its place until it is sent.
type held struct {
	out  any
	free func()
}

// heavy says whether a request has a large body, or does not say how large it is.
func heavy(r *http.Request) bool { return r.ContentLength < 0 || r.ContentLength > heavyFrom }

// large gives a handler a place when its request is heavy.
func (s *Server) large(h func(u *user, w http.ResponseWriter, r *http.Request) (any, error)) func(u *user, w http.ResponseWriter, r *http.Request) (any, error) {
	return func(u *user, w http.ResponseWriter, r *http.Request) (any, error) {
		if heavy(r) {
			body, err := s.receive(u, w, r)
			if err != nil {
				return nil, err
			}
			defer func() { _ = body.Close() }()
			free, err := s.slots.take(r.Context(), u.ID, slotWait)
			if err != nil {
				return nil, err
			}
			defer free()
			r.Body = body
		}
		return h(u, w, r)
	}
}

// body is a request that came in completely. What was read of it is no longer kept.
type body struct {
	parts [][]byte
	free  []func()
}

func (b *body) add(part []byte, free func()) {
	b.parts, b.free = append(b.parts, part), append(b.free, free)
}

func (b *body) Read(p []byte) (int, error) {
	for len(b.parts) > 0 && len(b.parts[0]) == 0 {
		b.free[0]()
		b.parts[0] = nil
		b.parts, b.free = b.parts[1:], b.free[1:]
	}
	if len(b.parts) == 0 {
		return 0, io.EOF
	}
	n := copy(p, b.parts[0])
	b.parts[0] = b.parts[0][n:]
	return n, nil
}

func (b *body) Close() error {
	for _, free := range b.free {
		free()
	}
	b.parts, b.free = nil, nil
	return nil
}

// receive takes a large request in, part by part. It ends one that stops sending or is too slow.
func (s *Server) receive(u *user, w http.ResponseWriter, r *http.Request) (*body, error) {
	if r.ContentLength > maxBody {
		return nil, bad("Invalid request")
	}
	conn := http.NewResponseController(w) // not every writer can set a time, and then the limit of the server counts
	end := time.Now().Add(bodyTime)
	in, out := http.MaxBytesReader(w, r.Body, maxBody), &body{}
	for {
		free, err := s.bodies.takeN(r.Context(), u.ID, bodyPart, slotWait)
		if err != nil {
			_ = out.Close()
			return nil, err
		}
		late := time.Now().Add(s.partTime)
		if late.After(end) {
			late = end
		}
		_ = conn.SetReadDeadline(late)
		part := make([]byte, bodyPart)
		n, err := io.ReadFull(in, part)
		out.add(part[:n], free)
		switch {
		case err == nil:
			continue
		case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF) && (r.ContentLength < 0 || out.size() == r.ContentLength):
			_ = conn.SetReadDeadline(time.Time{}) // or it would end the request while it is handled
			return out, nil
		}
		_ = out.Close()
		if errors.Is(err, os.ErrDeadlineExceeded) {
			return nil, &apiErr{408, "busy", "The connection was too slow. Try again in a moment."}
		}
		return nil, bad("Invalid request")
	}
}

func (b *body) size() (n int64) {
	for _, p := range b.parts {
		n += int64(len(p))
	}
	return n
}

// leastUsed gives the keys to remove when a table is full: one in a hundred, so that looking for them
// is not done for every new one. before says which of two goes first.
func leastUsed[V any](m map[string]V, before func(a, b V) int) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.SortFunc(keys, func(a, b string) int { return cmp.Or(before(m[a], m[b]), cmp.Compare(a, b)) })
	return keys[:max(len(keys)/100, 1)]
}
