package api_test

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/rs/zerolog"

	"github.com/IAMichan/atrium/core/internal/api"
	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/sync"
	"github.com/IAMichan/atrium/core/internal/sync/crypt"
	"github.com/IAMichan/atrium/core/internal/syncserver"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

func init() { crypt.LowerKDFFloorForTests(crypt.TestKDF()) } // cheap derivations in tests only

// serveSynced is an Atrium with the sample chats that can sign in to a sync server.
func serveSynced(t *testing.T, name string) *httptest.Server {
	t.Helper()
	kdf := crypt.TestKDF()
	var eng *sync.Engine
	srv := newDemo(t, nil, func(o *api.Options) {
		var err error
		eng, err = sync.New(sync.Options{Log: zerolog.Nop(), Store: o.Store, Hub: o.Hub, Dir: t.TempDir(), DeviceName: name, KDF: &kdf})
		if err != nil {
			t.Fatal(err)
		}
		o.Sync = eng
	})
	own, remote := srv.Handler(), srv.Remote()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		session := r.Header.Get("X-Browser") // as asBrowser sends it
		if session == "" {
			own.ServeHTTP(w, r)
			return
		}
		remote.ServeHTTP(w, r.WithContext(webaccess.WithVisitor(r.Context(), session)))
	}))
	t.Cleanup(func() { ts.Close(); _ = eng.Close() })
	return ts
}

func syncServer(t *testing.T) string {
	t.Helper()
	srv, err := syncserver.New(syncserver.Config{DataDir: t.TempDir(), Signup: syncserver.SignupOpen, Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() { ts.Close(); _ = srv.Close() })
	return ts.URL
}

func networks(t *testing.T, ts *httptest.Server) (n int) {
	t.Helper()
	var list []model.Account
	if code := call(t, ts, "GET", "/v1/accounts", nil, &list); code != http.StatusOK {
		t.Fatalf("accounts: %d", code)
	}
	return len(list)
}

// Signing out leaves everything where it is, unless the person asked to clear this computer. The other
// computers keep theirs in both cases.
func TestSigningOutRemovesOnlyWhatWasAsked(t *testing.T) {
	t.Parallel()
	server := syncServer(t)
	home, work := serveSynced(t, "home"), serveSynced(t, "work")
	login := map[string]string{"server": server, "user": "alex", "password": "correct horse battery"}
	had := networks(t, home)
	if had == 0 || networks(t, work) != had {
		t.Fatal("setup: no networks")
	}
	if code := call(t, home, "POST", "/v1/sync/signup", login, nil); code != http.StatusOK {
		t.Fatalf("sign up: %d", code)
	}
	if code := call(t, work, "POST", "/v1/sync/signin", login, nil); code != http.StatusOK {
		t.Fatalf("sign in: %d", code)
	}
	call(t, home, "POST", "/v1/sync/now", nil, nil)
	call(t, work, "POST", "/v1/sync/now", nil, nil)

	var st sync.Status
	if code := call(t, work, "POST", "/v1/sync/signout", map[string]any{"remove_local": true}, &st); code != http.StatusOK || st.SignedIn {
		t.Fatalf("sign out: %d %+v", code, st)
	}
	if n := networks(t, work); n != 0 {
		t.Errorf("%d networks are still on the computer that was cleared", n)
	}
	call(t, home, "POST", "/v1/sync/now", nil, &st)
	if n := networks(t, home); n != had || !st.SignedIn {
		t.Errorf("the other computer has %d of %d networks: %+v", n, had, st)
	}
	if code := call(t, home, "POST", "/v1/sync/signout", map[string]any{}, &st); code != http.StatusOK || st.SignedIn {
		t.Fatalf("sign out: %d %+v", code, st)
	}
	if n := networks(t, home); n != had {
		t.Errorf("signing out removed networks: %d of %d left", n, had)
	}
}

// Every new recovery key needs the password, and is the only one that works after that.
func TestRecoveryKeysOfTheAccount(t *testing.T) {
	t.Parallel()
	server := syncServer(t)
	home, other := serveSynced(t, "home"), serveSynced(t, "other")
	const old, fresh = "correct horse battery", "another long password"
	var key struct {
		RecoveryKey string `json:"recovery_key"`
	}
	ask := func(path string, body map[string]any) (string, int) {
		t.Helper()
		key.RecoveryKey = ""
		code := call(t, home, "POST", "/v1/sync/"+path, body, &key)
		return key.RecoveryKey, code
	}
	first, code := ask("signup", map[string]any{"server": server, "user": "alex", "password": old})
	if code != http.StatusOK || first == "" {
		t.Fatalf("sign up: %d", code)
	}
	keys := []string{first}
	for _, path := range []string{"recovery-key", "rekey"} {
		if k, code := ask(path, map[string]any{"password": "wrong password"}); code < 400 || k != "" {
			t.Errorf("%s with a wrong password: %d", path, code)
		}
		k, code := ask(path, map[string]any{"password": old})
		if code != http.StatusOK || k == "" {
			t.Fatalf("%s: %d", path, code)
		}
		keys = append(keys, k)
	}
	recoverWith := func(k string) int {
		return call(t, other, "POST", "/v1/sync/recover", map[string]any{"server": server, "user": "alex", "recovery_key": k, "password": fresh}, nil)
	}
	for i, k := range keys[:2] {
		if code := recoverWith(k); code < 400 {
			t.Fatalf("recovery key %d still works: %d", i+1, code)
		}
	}
	if code := recoverWith(strings.ToLower(keys[2])); code != http.StatusOK {
		t.Fatalf("the newest recovery key: %d", code)
	}
	if code := call(t, home, "POST", "/v1/sync/password", map[string]any{"old_password": old, "new_password": "yet another password"}, nil); code < 400 {
		t.Errorf("the old password still changes the account: %d", code)
	}
}

// A computer can get a name of its own. The other computers show it, and it stays after signing in again.
func TestRenamingTheComputer(t *testing.T) {
	t.Parallel()
	server := syncServer(t)
	home, work := serveSynced(t, "device-171.home"), serveSynced(t, "work")
	login := map[string]string{"server": server, "user": "alex", "password": "correct horse battery"}
	rename := func(name string) (st sync.Status, code int) {
		t.Helper()
		code = call(t, home, "PUT", "/v1/sync/options", map[string]any{"device_name": name}, nil)
		call(t, home, "GET", "/v1/sync/status", nil, &st)
		return st, code
	}
	if _, code := rename("Laptop"); code == http.StatusOK {
		t.Fatal("renamed without an account")
	}
	if code := call(t, home, "POST", "/v1/sync/signup", login, nil); code != http.StatusOK {
		t.Fatalf("sign up: %d", code)
	}
	if code := call(t, work, "POST", "/v1/sync/signin", login, nil); code != http.StatusOK {
		t.Fatalf("sign in: %d", code)
	}
	call(t, home, "POST", "/v1/sync/now", nil, nil)

	seen := func(want string) {
		t.Helper()
		call(t, home, "POST", "/v1/sync/now", nil, nil)
		call(t, work, "POST", "/v1/sync/now", nil, nil)
		var list []sync.DeviceInfo
		call(t, work, "GET", "/v1/sync/devices", nil, &list)
		for _, d := range list {
			if !d.Current && d.Name != want {
				t.Errorf("the other computer shows %q, not %q", d.Name, want)
			}
		}
		if len(list) != 2 {
			t.Errorf("%d computers", len(list))
		}
	}
	seen("device-171.home")
	if st, code := rename("  My   laptop "); code != http.StatusOK || st.DeviceName != "My laptop" {
		t.Fatalf("rename: %d %q", code, st.DeviceName)
	}
	seen("My laptop")
	for _, bad := range []string{strings.Repeat("a", 61), "a\x00b"} {
		if _, code := rename(bad); code != http.StatusBadRequest {
			t.Errorf("%q: %d", bad, code)
		}
	}
	var st sync.Status
	if code := call(t, home, "POST", "/v1/sync/signin", login, &st); code != http.StatusOK || st.DeviceName != "My laptop" {
		t.Errorf("after signing in again: %d %q", code, st.DeviceName)
	}
	if st, code := rename(""); code != http.StatusOK || st.DeviceName != "device-171.home" {
		t.Errorf("back to the name of the system: %d %q", code, st.DeviceName)
	}
}

// A phone or browser gets its name from a computer: in the list there, or because it asks for one itself.
func TestNamingABrowser(t *testing.T) {
	t.Parallel()
	server := syncServer(t)
	home, work, phone := serveSynced(t, "home"), serveSynced(t, "work"), serveSynced(t, "phone")
	login := map[string]string{"server": server, "user": "alex", "password": "correct horse battery"}
	if code := call(t, home, "POST", "/v1/sync/signup", login, nil); code != http.StatusOK {
		t.Fatalf("sign up: %d", code)
	}
	// The phone never syncs, just as a browser.
	ids := map[*httptest.Server]string{}
	for _, ts := range []*httptest.Server{work, phone} {
		var st sync.Status
		if code := call(t, ts, "POST", "/v1/sync/signin", login, &st); code != http.StatusOK {
			t.Fatalf("sign in: %d", code)
		}
		ids[ts] = st.DeviceID
	}
	syncAll := func() {
		for _, ts := range []*httptest.Server{home, work, home} {
			call(t, ts, "POST", "/v1/sync/now", nil, nil)
		}
	}
	syncAll()
	seen := func(ts *httptest.Server, name, os string) {
		t.Helper()
		syncAll()
		var list []sync.DeviceInfo
		call(t, ts, "GET", "/v1/sync/devices", nil, &list)
		for _, d := range list {
			if d.ID == ids[phone] && (d.Name != name || d.OS != os) {
				t.Errorf("the phone is %q on %q, not %q on %q", d.Name, d.OS, name, os)
			}
		}
		if len(list) != 3 {
			t.Errorf("%d devices", len(list))
		}
	}
	name := func(id, to string) int {
		return call(t, home, "PUT", "/v1/sync/devices/"+id+"/name", map[string]string{"name": to}, nil)
	}
	seen(work, "Another computer", "")
	if code := name(ids[phone], "  My   phone "); code != http.StatusNoContent {
		t.Fatalf("naming: %d", code)
	}
	seen(work, "My phone", "browser")
	for id, to := range map[string]string{ids[work]: "Mine", "nobody": "Mine", ids[phone]: strings.Repeat("a", 61)} {
		if code := name(id, to); code != http.StatusBadRequest {
			t.Errorf("%s as %q: %d", id, to, code)
		}
	}

	// The browser itself, through the other computer.
	if code, out := asBrowser(t, work, ids[phone], "GET", "/v1/web/name", nil); code != http.StatusOK || !strings.Contains(out, `"My phone"`) {
		t.Errorf("its own name: %d %s", code, out)
	}
	if code, out := asBrowser(t, work, ids[phone], "PUT", "/v1/web/name", map[string]string{"name": "Chrome"}); code != http.StatusNoContent {
		t.Errorf("naming itself: %d %s", code, out)
	}
	seen(home, "Chrome", "browser")
	if code, _ := asBrowser(t, work, ids[phone], "PUT", "/v1/sync/devices/"+ids[phone]+"/name", map[string]string{"name": "x"}); code != http.StatusForbidden {
		t.Errorf("a browser in the list of devices: %d", code)
	}
	if code := name(ids[phone], ""); code != http.StatusNoContent {
		t.Errorf("without a name: %d", code)
	}
	seen(work, "Another computer", "browser")
}
