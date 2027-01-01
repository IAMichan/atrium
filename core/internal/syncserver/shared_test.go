package syncserver

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/sync/crypt"
	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

func (r *rig) inUse(s *slots) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.all
}

// Requests that come in slowly keep no place that somebody else needs, and they end.
func TestSlowSendersKeepNobodyOut(t *testing.T) {
	r := newRig(t, func(c *Config) { c.QuotaBytes = 64 << 20 })
	r.s.partTime = 3 * time.Second
	other := r.signup("other")
	addr := strings.TrimPrefix(r.ts.URL, "http://")
	for i := range slotsAll / slotsUser {
		// Slow requests from the previous group can still be using this limiter.
		r.s.rl.mu.Lock()
		clear(r.s.rl.m)
		r.s.rl.mu.Unlock()
		m := r.signup(fmt.Sprint("slow", i))
		for range slotsUser {
			c, err := net.Dial("tcp", addr)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = c.Close() }()
			if _, err = fmt.Fprintf(c, "POST /v1/push HTTP/1.1\r\nHost: %s\r\nAuthorization: Bearer %s\r\nContent-Length: %d\r\n\r\n{", addr, m.tok, maxBody); err != nil {
				t.Fatal(err)
			}
			if i > 0 {
				continue
			}
			go func() { // the answer says what is wrong
				res, err := http.ReadResponse(bufio.NewReader(c), nil)
				if err == nil {
					_ = res.Body.Close()
				}
				if err != nil || res.StatusCode != http.StatusRequestTimeout {
					t.Errorf("a slow request: %v %v", res, err)
				}
			}()
		}
	}
	for start := time.Now(); r.inUse(r.s.bodies) < slotsAll*bodyPart; time.Sleep(5 * time.Millisecond) {
		if time.Since(start) > 2*time.Second {
			t.Fatalf("%d bytes are waited for", r.inUse(r.s.bodies))
		}
	}
	start := time.Now()
	if code, b := r.do("POST", "/v1/push", other.tok, proto.PushRequest{Items: items("a", 4, 200<<10)}); code != http.StatusOK || time.Since(start) > 2*time.Second {
		t.Fatalf("somebody else: %d %s after %s", code, b, time.Since(start))
	}
	for start = time.Now(); r.inUse(r.s.bodies) > 0; time.Sleep(20 * time.Millisecond) {
		if time.Since(start) > 10*time.Second {
			t.Fatalf("%d bytes are still kept", r.inUse(r.s.bodies))
		}
	}
	if n := r.inUse(r.s.slots); n != 0 {
		t.Errorf("%d places are still taken", n)
	}
}

func TestBodiesAreBounded(t *testing.T) {
	s := newBodies()
	if _, err := s.takeN(t.Context(), "a", bodiesUser, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.takeN(t.Context(), "a", bodyPart, time.Millisecond); err == nil {
		t.Error("more than one account may have")
	}
	for i := range (bodiesAll - bodiesUser) / bodyPart {
		if _, err := s.takeN(t.Context(), fmt.Sprint(i), bodyPart, 0); err != nil {
			t.Fatal(i, err)
		}
	}
	if _, err := s.takeN(t.Context(), "z", bodyPart, time.Millisecond); err == nil {
		t.Error("more than there is")
	}
	// The largest that is allowed comes in whole, and one that is larger does not.
	r := newRig(t, nil)
	m := r.signup("devon")
	for size, want := range map[int]string{maxBody: "between 1 and 200", maxBody + 1: "Invalid request"} {
		req, _ := http.NewRequest("POST", r.ts.URL+"/v1/push", strings.NewReader("{}"+strings.Repeat(" ", size-2)))
		req.Header.Set("Authorization", "Bearer "+m.tok)
		req.Header.Set("Expect", "100-continue")
		res, err := http.DefaultTransport.RoundTrip(req)
		if err != nil {
			t.Fatal(err)
		}
		var e proto.Error
		_ = json.NewDecoder(res.Body).Decode(&e)
		_ = res.Body.Close()
		if res.StatusCode != http.StatusBadRequest || !strings.Contains(e.Message, want) {
			t.Errorf("%d bytes: %d %s", size, res.StatusCode, e.Message)
		}
	}
	if n := r.inUse(r.s.bodies); n != 0 {
		t.Errorf("%d bytes are still kept", n)
	}
}

// A write that was let in, and then waited while the session ended or the key was replaced, does nothing.
func TestAWriteThatCameInTooLateDoesNothing(t *testing.T) {
	for name, c := range map[string]struct{ change, code string }{
		"signed out": {`DELETE FROM sessions WHERE id = ?`, "session_revoked"},
		"a new key":  {`UPDATE users SET key_epoch = key_epoch + 1 WHERE id = (SELECT user_id FROM sessions WHERE id = ?)`, "epoch_stale"},
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t, nil)
			m := r.signup("devon")
			late := func(in any) *http.Request {
				b, _ := json.Marshal(in)
				req := httptest.NewRequest("POST", "/", strings.NewReader(string(b)))
				req.Header.Set("Authorization", "Bearer "+m.tok)
				return req
			}
			u, err := r.s.auth(late(nil))
			if err != nil {
				t.Fatal(err)
			}
			pass := crypt.FromPassword("new", crypt.NewSalt(), crypt.TestKDF())
			password := proto.SetPasswordRequest{Salt: crypt.NewSalt(), KDF: crypt.TestKDF(), AuthKey: pass.Auth, WrappedKey: []byte("w")}
			password.Proof = r.proof(m, "password", password.Bind())
			recovery := proto.SetRecoveryRequest{RecoveryAuth: make([]byte, 32), RecoveryBlob: []byte("b")}
			recovery.Proof = r.proof(m, "recovery", recovery.Bind())
			state := func() (out string) {
				if err := r.s.db.QueryRow(`SELECT rev || ' ' || epoch || ' ' || hex(auth_hash) || ' ' || hex(rec_hash) FROM users WHERE id = ?`, m.id).Scan(&out); err != nil {
					t.Fatal(err)
				}
				return out
			}
			before := state()
			if _, err = r.s.db.Exec(c.change, u.SessionID); err != nil {
				t.Fatal(err)
			}
			for route, h := range map[string]func() (any, error){
				"push": func() (any, error) {
					return r.s.push(u, httptest.NewRecorder(), late(proto.PushRequest{Items: items("a", 1, 10)}))
				},
				"password": func() (any, error) { return r.s.setPassword(u, httptest.NewRecorder(), late(password)) },
				"recovery": func() (any, error) { return r.s.setRecovery(u, httptest.NewRecorder(), late(recovery)) },
			} {
				var ae *apiErr
				if _, err := h(); !errors.As(err, &ae) || ae.code != c.code {
					t.Errorf("%s: %v", route, err)
				}
			}
			if after := state(); after != before {
				t.Errorf("something was written: %s, was %s", after, before)
			}
		})
	}
}

// New accounts leave room for those that were there before.
func TestNewAccountsLeaveRoom(t *testing.T) {
	r := newRig(t, func(c *Config) { c.MaxDataBytes = 40 << 20; c.QuotaBytes = 16 << 20 })
	old := r.signup("before")
	if _, err := r.s.db.Exec(`UPDATE users SET newcomer = 0`); err != nil { // made by an older version
		t.Fatal(err)
	}
	week := r.signup("week")
	r.clk.add(newcomerFor + time.Minute)
	push := func(m *member, name string) int {
		r.clk.add(6 * time.Second) // the size is looked at again
		code, _ := r.do("POST", "/v1/push", m.tok, proto.PushRequest{Items: items(name, 5, 200<<10)})
		return code
	}
	full := 0
	for i := 0; i < 6 && full < 2; i++ {
		m := r.signup(fmt.Sprint("new", i))
		for n, code := 0, http.StatusOK; code == http.StatusOK && n < 20; n++ {
			if code = push(m, fmt.Sprintf("p%d-", n)); code == http.StatusInsufficientStorage {
				full++
			}
		}
		if full > 0 {
			break
		}
	}
	if full == 0 {
		t.Fatal("new accounts could go on")
	}
	r.clk.add(6 * time.Second)
	if err := r.s.checkRoom(nil); !errors.Is(err, errFull) {
		t.Errorf("signing up: %v", err)
	}
	for _, m := range []*member{old, week} {
		if code := push(m, "mine"); code != http.StatusOK {
			t.Errorf("%s cannot write: %d", m.name, code)
		}
	}
}

func TestNewAccountsCountTheNextSnapshot(t *testing.T) {
	r := newRig(t, func(c *Config) { c.MaxDataBytes = 40 << 20; c.QuotaBytes = 16 << 20; c.SnapshotEvery = time.Hour })
	m := r.signup("new")
	for i := range 14 { // some 14 MB, and three times that with a snapshot
		if code, _ := r.do("POST", "/v1/push", m.tok, proto.PushRequest{Items: items(fmt.Sprintf("p%d-", i), 5, 200<<10)}); code != http.StatusOK {
			break
		}
	}
	r.clk.add(6 * time.Second)
	if err := r.s.checkRoom(nil); !errors.Is(err, errFull) {
		t.Errorf("signing up: %v", err)
	}
	if err := r.s.checkRoom(&user{}); err != nil {
		t.Errorf("an older account: %v", err)
	}
}

func TestReserveSetting(t *testing.T) {
	for v, want := range map[string]int{"": 0, "0": -1, "35": 35, "91": -2, "x": -2} {
		c, err := ConfigFromEnv(func(k string) string {
			if k == "ATRIUM_SYNC_RESERVE_PERCENT" {
				return v
			}
			return ""
		})
		if (err != nil) != (want == -2) || err == nil && c.ReservePercent != want {
			t.Errorf("%q: %d %v", v, c.ReservePercent, err)
		}
	}
	if r := newRig(t, nil); r.s.cfg.ReservePercent != 20 {
		t.Errorf("default %d", r.s.cfg.ReservePercent)
	}
}
