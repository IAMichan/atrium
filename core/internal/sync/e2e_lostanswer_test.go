package sync_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/store"
	async "github.com/IAMichan/atrium/core/internal/sync"
	"github.com/IAMichan/atrium/core/internal/sync/crypt"
)

// losing gives the swap of the key to the server, and loses the answer.
type losing struct {
	h       http.Handler
	refuse  atomic.Bool // the server never gets it, and something in between says so
	silent  atomic.Bool // after the swap the server is out of reach
	swapped atomic.Bool
}

func (l *losing) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	commit := r.URL.Path == "/v1/rekey/commit"
	switch {
	case commit && l.refuse.Load():
		w.WriteHeader(http.StatusBadGateway)
		return
	case commit:
		l.h.ServeHTTP(httptest.NewRecorder(), r)
		l.swapped.Store(true)
	case !l.swapped.Load() || !l.silent.Load():
		l.h.ServeHTTP(w, r)
		return
	}
	if c, _, err := w.(http.Hijacker).Hijack(); err == nil {
		_ = c.Close()
	}
}

func losingServer(t *testing.T) (*env, *losing) {
	t.Helper()
	e := newServer(t, nil)
	l := &losing{h: e.srv.Handler()}
	ts := httptest.NewServer(l)
	t.Cleanup(func() { ts.CloseClientConnections(); ts.Close() })
	e.url = ts.URL
	return e, l
}

func TestANewKeyCountsWhenOnlyTheAnswerGotLost(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	e, _ := losingServer(t)
	a := newDevice(t, "alpha", "bob")
	signUp(t, e, a)
	a.sync()
	rk, err := a.eng.RotateKey(ctx, pass1)
	if err != nil || rk == "" {
		t.Fatalf("the key was replaced, so the person gets the recovery key: %q %v", rk, err)
	}
	a.patch("bob", store.ChatPatch{Pinned: ptr(true)})
	a.sync()
	b := newDevice(t, "beta", "bob")
	signIn(t, e, b, pass1)
	settle(a, b)
	if !b.chat("bob").Pinned {
		t.Error("both have the new key, so this syncs")
	}
}

// The server is gone right after the swap, and Atrium closes before it is back.
func TestANewKeyIsFoundAgainAfterARestart(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	e, l := losingServer(t)
	a := newDevice(t, "alpha", "bob")
	signUp(t, e, a)
	a.sync()
	l.silent.Store(true)
	if _, err := a.eng.RotateKey(ctx, pass1); err == nil || !strings.Contains(err.Error(), "not known yet") {
		t.Fatalf("the person must hear that it is not known: %v", err)
	}
	l.silent.Store(false)
	if err := a.eng.Close(); err != nil {
		t.Fatal(err)
	}
	kdf := crypt.TestKDF()
	eng, err := async.New(async.Options{Log: zerolog.Nop(), Store: a.st, Hub: a.hub, Dir: filepath.Join(a.dir, "sync"), Secrets: a.ring,
		DeviceName: "alpha", Platform: "test", KDF: &kdf, Now: time.Now})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = eng.Close() })
	a.eng = eng
	a.patch("bob", store.ChatPatch{Pinned: ptr(true)})
	a.sync()
	st := a.eng.Status(ctx)
	if st.State != "up_to_date" || !st.RekeyAdvised || st.Warning == nil || st.Warning.Kind != async.WarnKeyReplaced {
		t.Errorf("state %q, another key advised %v, warning %+v", st.State, st.RekeyAdvised, st.Warning)
	}
	b := newDevice(t, "beta", "bob")
	signIn(t, e, b, pass1)
	settle(a, b)
	if !b.chat("bob").Pinned {
		t.Error("nothing was lost")
	}
}

func TestAnOldKeyStaysWhenTheSwapDidNotArrive(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	e, l := losingServer(t)
	a := newDevice(t, "alpha", "bob")
	signUp(t, e, a)
	a.sync()
	l.refuse.Store(true)
	if _, err := a.eng.RotateKey(ctx, pass1); err == nil {
		t.Fatal("the swap did not happen")
	}
	l.refuse.Store(false)
	a.patch("bob", store.ChatPatch{Pinned: ptr(true)})
	a.sync()
	if st := a.eng.Status(ctx); st.State != "up_to_date" || st.RekeyAdvised {
		t.Errorf("%q, another key advised %v", st.State, st.RekeyAdvised)
	}
}
