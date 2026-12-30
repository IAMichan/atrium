package api

import (
	"context"
	"io"
	"log/slog"
	"net/http/httptest"
	"testing"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/sync"
	"github.com/IAMichan/atrium/core/internal/sync/crypt"
	"github.com/IAMichan/atrium/core/internal/syncserver"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// The computer whose chats show here can get another name there.
func TestTheNameOfTheFollowedComputerStaysCurrent(t *testing.T) {
	t.Parallel()
	srv, err := syncserver.New(syncserver.Config{DataDir: t.TempDir(), Signup: syncserver.SignupOpen, Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() { ts.Close(); _ = srv.Close() })
	kdf, hub := crypt.TestKDF(), events.NewHub()
	eng, err := sync.New(sync.Options{Log: zerolog.Nop(), Hub: hub, Dir: t.TempDir(), KDF: &kdf})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = eng.Close() })
	if _, err = eng.SignUp(context.Background(), ts.URL, "alex", "correct horse battery", "", ""); err != nil {
		t.Fatal(err)
	}
	if err = eng.SetFollow(&sync.Follow{ID: "pc", Name: "device-171.home", Here: true}); err != nil {
		t.Fatal(err)
	}
	s := &Server{Options: Options{Log: zerolog.Nop(), Sync: eng, Hub: hub, Source: &elsewhere{list: []webaccess.Source{{ID: "pc", Name: "Laptop"}, {ID: "other", Name: "Desk"}}}}}
	if _, err = s.syncSources(nil, httptest.NewRequest("GET", "/v1/sync/sources", nil)); err != nil {
		t.Fatal(err)
	}
	if f := eng.Following(); f == nil || *f != (sync.Follow{ID: "pc", Name: "Laptop", Here: true}) {
		t.Errorf("%+v", f)
	}
}
