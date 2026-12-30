package syncserver

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

func appleKey(t *testing.T, curve elliptic.Curve) (*ecdsa.PrivateKey, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(curve, rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return key, string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

func TestAppleFromEnv(t *testing.T) {
	key, file := appleKey(t, elliptic.P256())
	_, other := appleKey(t, elliptic.P384())
	const app = "ABCDE12345.com.example.atrium"
	read := func(app, id, key string) (*AppleApp, error) {
		return appleFromEnv(func(name string) string {
			return map[string]string{"ATRIUM_SYNC_APPLE_APP": app, "ATRIUM_SYNC_APPLE_KEY_ID": id, "ATRIUM_SYNC_APPLE_KEY": key}[name]
		})
	}
	if a, err := read("", "", ""); a != nil || err != nil {
		t.Errorf("nothing set: %+v %v", a, err)
	}
	if a, err := read(app, "", ""); err != nil || a.Team != "ABCDE12345" || a.Bundle != "com.example.atrium" || a.Key != nil || newApple(a) != nil {
		t.Errorf("only passkeys: %+v %v", a, err)
	}
	for how, v := range map[string]string{
		"the file": file, "in one line": strings.ReplaceAll(file, "\n", `\n`), "base64": base64.StdEncoding.EncodeToString([]byte(file)),
	} {
		if a, err := read(app, "KEYKEY1234", v); err != nil || !a.Key.Equal(key) {
			t.Errorf("%s: %v", how, err)
		}
	}
	for what, c := range map[string][3]string{
		"no team": {"com.example.atrium", "KEYKEY1234", file}, "no app": {"", "KEYKEY1234", file}, "no id": {app, "", file},
		"no key": {app, "KEYKEY1234", ""}, "another curve": {app, "KEYKEY1234", other}, "no file": {app, "KEYKEY1234", "secret words"},
	} {
		if _, err := read(c[0], c[1], c[2]); err == nil || strings.Contains(err.Error(), "secret words") {
			t.Errorf("%s: %v", what, err)
		}
	}
}

// fakeApple answers as Apple does, and keeps what it got.
type fakeApple struct {
	t      *testing.T
	key    *ecdsa.PrivateKey
	status int
	reason string
	got    []*http.Request
	bodies [][]byte
}

func (f *fakeApple) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.got, f.bodies = append(f.got, r), append(f.bodies, body)
	parts := strings.Split(strings.TrimPrefix(r.Header.Get("Authorization"), "bearer "), ".")
	if len(parts) != 3 {
		f.t.Fatalf("Authorization is %q", r.Header.Get("Authorization"))
	}
	sig, _ := base64.RawURLEncoding.DecodeString(parts[2])
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if len(sig) != 64 || !ecdsa.Verify(&f.key.PublicKey, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		f.t.Error("the signature is wrong")
	}
	w.WriteHeader(f.status)
	if f.status != http.StatusOK {
		_ = json.NewEncoder(w).Encode(map[string]string{"reason": f.reason})
	}
}

func appleRig(t *testing.T) (*rig, *fakeApple, *fakeApple) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	key, _ := appleKey(t, elliptic.P256())
	r := newRig(t, func(c *Config) {
		c.WebDir = dir
		c.Apple = &AppleApp{Team: "ABCDE12345", Bundle: "com.example.atrium", KeyID: "KEYKEY1234", Key: key}
	})
	live, test := &fakeApple{t: t, key: key, status: 200}, &fakeApple{t: t, key: key, status: 200}
	for f, to := range map[*fakeApple]*string{live: &r.s.apple.live, test: &r.s.apple.test} {
		ts := httptest.NewServer(f)
		t.Cleanup(ts.Close)
		*to = ts.URL
	}
	return r, live, test
}

func (r *rig) addApple(token string, d proto.AppleDevice) (int, string) {
	r.t.Helper()
	code, body := r.do("POST", "/v1/apple", token, d)
	var out proto.AppleID
	_ = json.Unmarshal(body, &out)
	return code, out.ID
}

func TestAppleNotifications(t *testing.T) {
	r, live, test := appleRig(t)
	m, other := r.signup("devon"), r.signup("robin")
	page := r.browser(m)
	token := strings.Repeat("ab", 32)
	code, id := r.addApple(page.tok, proto.AppleDevice{Token: strings.ToUpper(token)})
	if code != 200 || len(id) < 20 {
		t.Fatalf("add: %d %q", code, id)
	}
	msg := proto.AppleMessage{Data: bytes.Repeat([]byte{7}, proto.MaxAppleMessage), Topic: "topic_-1", TTL: 60}
	if code, body := r.do("POST", "/v1/apple/"+id, m.tok, msg); code != 200 && code != 204 {
		t.Fatalf("send: %d %s", code, body)
	}
	if len(live.got) != 1 || len(test.got) != 0 {
		t.Fatalf("%d live, %d test", len(live.got), len(test.got))
	}
	got, h := live.got[0], live.got[0].Header
	if got.URL.Path != "/3/device/"+token || h.Get("Apns-Topic") != "com.example.atrium" || h.Get("Apns-Push-Type") != "alert" || h.Get("Apns-Collapse-Id") != "topic_-1" {
		t.Errorf("%s %v", got.URL.Path, h)
	}
	if len(live.bodies[0]) > 4096 {
		t.Errorf("Apple refuses %d bytes", len(live.bodies[0]))
	}
	var payload struct {
		Aps struct {
			Alert map[string]string
			Mut   int `json:"mutable-content"`
		}
		M []byte
	}
	if err := json.Unmarshal(live.bodies[0], &payload); err != nil || payload.Aps.Mut != 1 || payload.Aps.Alert["loc-key"] != "NEW_MESSAGE" || !bytes.Equal(payload.M, msg.Data) {
		t.Errorf("%v %s", err, live.bodies[0][:200])
	}

	quiet := proto.AppleMessage{Data: []byte("x"), Quiet: true}
	if code, body := r.do("POST", "/v1/apple/"+id, m.tok, quiet); code >= 300 {
		t.Fatalf("quiet: %d %s", code, body)
	}
	if h = live.got[1].Header; h.Get("Apns-Push-Type") != "background" || h.Get("Apns-Priority") != "5" || strings.Contains(string(live.bodies[1]), "alert") {
		t.Errorf("quiet: %v %s", h, live.bodies[1])
	}
	live.got, live.bodies = live.got[:1], live.bodies[:1]

	for what, c := range map[string]struct {
		token, id string
		in        proto.AppleMessage
		want      int
	}{
		"another account": {other.tok, id, msg, 404}, "the page itself": {page.tok, id, msg, 403}, "a stranger": {"", id, msg, 401},
		"an unknown one": {m.tok, "unknown", msg, 404}, "nothing": {m.tok, id, proto.AppleMessage{}, 400},
		"too large":     {m.tok, id, proto.AppleMessage{Data: append(msg.Data, 7)}, 400},
		"a wrong topic": {m.tok, id, proto.AppleMessage{Data: []byte("x"), Topic: "a\r\nb"}, 400},
	} {
		if code, _ := r.do("POST", "/v1/apple/"+c.id, c.token, c.in); code != c.want {
			t.Errorf("%s: %d, want %d", what, code, c.want)
		}
	}
	if len(live.got) != 1 {
		t.Errorf("%d reached Apple", len(live.got)-1)
	}
	for _, wrong := range []string{"", "xyz", "../../x", strings.Repeat("ab", 200)} {
		if code, _ := r.addApple(page.tok, proto.AppleDevice{Token: wrong}); code != 400 {
			t.Errorf("token %q: %d", wrong, code)
		}
	}

	// Apple says that the app is gone: so is the address.
	live.status, live.reason = 410, "Unregistered"
	for _, want := range []int{404, 404} {
		if code, _ := r.do("POST", "/v1/apple/"+id, m.tok, msg); code != want {
			t.Errorf("gone: %d", code)
		}
	}
	if len(live.got) != 2 {
		t.Errorf("it was asked %d times", len(live.got))
	}
}

func TestAppleAnswers(t *testing.T) {
	r, live, _ := appleRig(t)
	m := r.signup("devon")
	_, id := r.addApple(r.browser(m).tok, proto.AppleDevice{Token: strings.Repeat("ab", 32)})
	send := func() int {
		code, _ := r.do("POST", "/v1/apple/"+id, m.tok, proto.AppleMessage{Data: []byte("x")})
		return code
	}
	bearer := func() string { return live.got[len(live.got)-1].Header.Get("Authorization") }
	send()
	first := bearer()
	if send(); bearer() != first {
		t.Error("it signs each time, which Apple refuses")
	}
	r.clk.add(appleKeyFor + time.Minute)
	if send(); bearer() == first {
		t.Error("the signature is too old")
	}
	first = bearer()
	live.status, live.reason = 403, "ExpiredProviderToken"
	if code := send(); code != 502 {
		t.Errorf("refused: %d", code)
	}
	live.status = 200
	if code := send(); code >= 300 || bearer() == first {
		t.Errorf("after a refusal: %d", code)
	}
	live.status, live.reason = 429, "TooManyRequests"
	if code := send(); code != 429 {
		t.Errorf("too many: %d", code)
	}
	live.status, live.reason = 400, "BadDeviceToken"
	if code := send(); code != 404 {
		t.Errorf("a wrong address: %d", code)
	}
}

func TestAnAppleDeviceHasOneOwner(t *testing.T) {
	r, live, test := appleRig(t)
	m, other := r.signup("devon"), r.signup("robin")
	page, next := r.browser(m), r.browser(other)
	d := proto.AppleDevice{Token: strings.Repeat("cd", 32), Test: true}
	_, first := r.addApple(page.tok, d)
	_, second := r.addApple(next.tok, d) // somebody else signs in on it
	msg := proto.AppleMessage{Data: []byte("x")}
	if code, _ := r.do("POST", "/v1/apple/"+first, m.tok, msg); code != 404 {
		t.Errorf("the one before still sends there: %d", code)
	}
	if code, _ := r.do("POST", "/v1/apple/"+second, other.tok, msg); code >= 300 || len(test.got) != 1 || len(live.got) != 0 {
		t.Errorf("%d, %d test, %d live", code, len(test.got), len(live.got))
	}
	if code, _ := r.do("DELETE", "/v1/apple/"+second, page.tok, nil); code >= 300 {
		t.Errorf("remove: %d", code)
	}
	if code, _ := r.do("POST", "/v1/apple/"+second, other.tok, msg); code >= 300 {
		t.Errorf("somebody else removed it: %d", code)
	}
	if code, _ := r.do("POST", "/v1/logout", next.tok, nil); code >= 300 {
		t.Fatalf("sign out: %d", code)
	}
	if code, _ := r.do("POST", "/v1/apple/"+second, other.tok, msg); code != 404 {
		t.Errorf("after signing out: %d", code)
	}
}

func TestAppleSite(t *testing.T) {
	r, _, _ := appleRig(t)
	code, body := r.do("GET", "/.well-known/apple-app-site-association", "", nil)
	if code != 200 || strings.TrimSpace(string(body)) != `{"webcredentials":{"apps":["ABCDE12345.com.example.atrium"]}}` {
		t.Errorf("%d %s", code, body)
	}
}
