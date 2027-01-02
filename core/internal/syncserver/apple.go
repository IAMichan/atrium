package syncserver

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

// The app for iPhone and iPad (ios/). Apple only takes notifications for an app from who has its key,
// and that key cannot be in every Atrium. So an Atrium gives its message here, sealed for one device
// (core/internal/push), and this passes it on. Neither this server nor Apple can read it: both see
// that something came, when and how large it is.

const (
	appleLive = "https://api.push.apple.com"
	appleTest = "https://api.sandbox.push.apple.com" // for an app that Xcode put on a device
	// appleKeyFor is how long one signature is used. Apple wants a new one within the hour, and not
	// more often than every twenty minutes.
	appleKeyFor = 40 * time.Minute
	appleKeep   = 12 * time.Hour
)

// AppleApp is the app that notifications go to, and the key of Apple to send them with.
type AppleApp struct {
	Team   string // the ten characters of the developer account
	Bundle string // com.infaris.atrium
	KeyID  string
	Key    *ecdsa.PrivateKey // nil: only passkeys, no notifications
}

var (
	appleTen    = regexp.MustCompile(`^[A-Z0-9]{10}$`)
	appleBundle = regexp.MustCompile(`^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$`)
	appleTopic  = regexp.MustCompile(`^[\w-]{1,64}$`)
)

func appleFromEnv(get func(string) string) (*AppleApp, error) {
	app, keyID, key := get("ATRIUM_SYNC_APPLE_APP"), get("ATRIUM_SYNC_APPLE_KEY_ID"), get("ATRIUM_SYNC_APPLE_KEY")
	if app == "" && keyID == "" && key == "" {
		return nil, nil
	}
	team, bundle, _ := strings.Cut(app, ".")
	if !appleTen.MatchString(team) || !appleBundle.MatchString(bundle) {
		return nil, errors.New("ATRIUM_SYNC_APPLE_APP must be the team and the app, such as ABCDE12345.com.example.atrium")
	}
	a := &AppleApp{Team: team, Bundle: bundle, KeyID: keyID}
	if keyID == "" && key == "" {
		return a, nil
	}
	if !appleTen.MatchString(keyID) {
		return nil, errors.New("ATRIUM_SYNC_APPLE_KEY_ID must be the ten characters of the key")
	}
	var err error
	if a.Key, err = readAppleKey(key); err != nil {
		return nil, err // it does not have the key in it
	}
	return a, nil
}

// readAppleKey reads the .p8 file of Apple. Where a variable has one line only, the lines can be
// written with \n between them, or the whole file as base64.
func readAppleKey(v string) (*ecdsa.PrivateKey, error) {
	wrong := errors.New("ATRIUM_SYNC_APPLE_KEY must have the content of the .p8 file of Apple")
	text := strings.ReplaceAll(strings.TrimSpace(v), `\n`, "\n")
	if raw, err := base64.StdEncoding.DecodeString(text); err == nil && bytes.HasPrefix(raw, []byte("-----BEGIN")) {
		text = string(raw)
	}
	block, _ := pem.Decode([]byte(text))
	if block == nil {
		return nil, wrong
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, wrong
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || key.Curve != elliptic.P256() {
		return nil, wrong
	}
	return key, nil
}

// apple sends to Apple.
type apple struct {
	app  *AppleApp
	http *http.Client
	live string // variables for the tests
	test string

	mu    sync.Mutex
	token string
	at    time.Time
}

func newApple(app *AppleApp) *apple {
	if app == nil || app.Key == nil {
		return nil
	}
	return &apple{app: app, live: appleLive, test: appleTest,
		// The standard transport speaks HTTP/2, which Apple asks for.
		http: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// bearer is the signature that says who sends.
func (a *apple) bearer(now time.Time) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.token != "" && now.Sub(a.at) < appleKeyFor {
		return a.token, nil
	}
	b64 := base64.RawURLEncoding
	head, _ := json.Marshal(map[string]string{"alg": "ES256", "kid": a.app.KeyID})
	claims, _ := json.Marshal(map[string]any{"iss": a.app.Team, "iat": now.Unix()})
	body := b64.EncodeToString(head) + "." + b64.EncodeToString(claims)
	sum := sha256.Sum256([]byte(body))
	r, s, err := ecdsa.Sign(rand.Reader, a.app.Key, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	a.token, a.at = body+"."+b64.EncodeToString(sig), now
	return a.token, nil
}

// forget makes the next message sign again, after Apple refused the signature.
func (a *apple) forget() {
	a.mu.Lock()
	a.token = ""
	a.mu.Unlock()
}

type appleDevice struct {
	id, token string
	test      bool
}

// errAppleGone says that the app is no longer on that device, or may not notify there.
var errAppleGone = errors.New("the device no longer takes notifications")

// applePayload is what the app gets (ios/Notify). The words are only shown when it cannot open the
// message; they come from the app itself, in the language of the device.
func applePayload(sealed []byte, quiet bool) ([]byte, error) {
	if quiet {
		return json.Marshal(map[string]any{"aps": map[string]any{"content-available": 1}, "m": sealed})
	}
	return json.Marshal(map[string]any{
		"aps": map[string]any{
			"alert":           map[string]string{"title": "Atrium", "loc-key": "NEW_MESSAGE"},
			"sound":           "default",
			"mutable-content": 1,
		},
		"m": sealed,
	})
}

func (a *apple) send(ctx context.Context, d appleDevice, in proto.AppleMessage, now time.Time) error {
	body, err := applePayload(in.Data, in.Quiet)
	if err != nil {
		return err
	}
	bearer, err := a.bearer(now)
	if err != nil {
		return err
	}
	host := a.live
	if d.test {
		host = a.test
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, host+"/3/device/"+d.token, bytes.NewReader(body))
	if err != nil {
		return err
	}
	ttl := min(max(0, time.Duration(in.TTL)*time.Second), appleKeep)
	req.Header.Set("Authorization", "bearer "+bearer)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Apns-Topic", a.app.Bundle)
	kind, priority := "alert", "10"
	if in.Quiet {
		kind, priority = "background", "5" // what Apple asks for one that shows nothing
	}
	req.Header.Set("Apns-Push-Type", kind)
	req.Header.Set("Apns-Priority", priority)
	req.Header.Set("Apns-Expiration", strconv.FormatInt(now.Add(ttl).Unix(), 10))
	if in.Topic != "" {
		req.Header.Set("Apns-Collapse-Id", in.Topic) // a newer one takes the place of the one before
	}
	res, err := a.http.Do(req) // #nosec G704 -- always a host of Apple, and the token is hexadecimal
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	var why struct {
		Reason string `json:"reason"`
	}
	_ = json.NewDecoder(io.LimitReader(res.Body, 4<<10)).Decode(&why)
	switch {
	case res.StatusCode == http.StatusOK:
		return nil
	case res.StatusCode == http.StatusGone, why.Reason == "BadDeviceToken", why.Reason == "DeviceTokenNotForTopic":
		return errAppleGone
	case res.StatusCode == http.StatusTooManyRequests:
		return &apiErr{429, "rate_limited", "Apple asks to send fewer notifications to this device"}
	case res.StatusCode == http.StatusForbidden:
		a.forget()
	}
	return fmt.Errorf("apple answered %d %s", res.StatusCode, why.Reason)
}

// addApple keeps the address of the app on a device, for the session that asks. It ends with it.
func (s *Server) addApple(u *user, w http.ResponseWriter, r *http.Request) (any, error) {
	var in proto.AppleDevice
	if err := decode(w, r, maxSmallBody, &in); err != nil {
		return nil, err
	}
	token := strings.ToLower(in.Token)
	if raw, err := hex.DecodeString(token); err != nil || len(raw) < 16 || len(raw) > 100 {
		return nil, bad("Invalid request")
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	// One for each session, and one for each device: after somebody else signed in on it, the one
	// before must not send there any more.
	if _, err = tx.ExecContext(r.Context(), `DELETE FROM apple_devices WHERE session_id = ? OR token = ?`, u.SessionID, token); err != nil {
		return nil, err
	}
	id := newID()
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO apple_devices (id, user_id, session_id, token, test, created) VALUES (?, ?, ?, ?, ?, ?)`,
		id, u.ID, u.SessionID, token, in.Test, s.now().UnixMilli()); err != nil {
		return nil, err
	}
	return proto.AppleID{ID: id}, tx.Commit()
}

func (s *Server) removeApple(u *user, _ http.ResponseWriter, r *http.Request) (any, error) {
	_, err := s.db.ExecContext(r.Context(), `DELETE FROM apple_devices WHERE id = ? AND user_id = ?`, r.PathValue("id"), u.ID)
	return nil, err
}

// sendApple passes a sealed message on. Only an Atrium of the same account can send to a device.
func (s *Server) sendApple(u *user, w http.ResponseWriter, r *http.Request) (any, error) {
	var in proto.AppleMessage
	if err := decode(w, r, maxSmallBody, &in); err != nil {
		return nil, err
	}
	if len(in.Data) == 0 || len(in.Data) > proto.MaxAppleMessage || in.Topic != "" && !appleTopic.MatchString(in.Topic) {
		return nil, bad("Invalid request")
	}
	d := appleDevice{id: r.PathValue("id")}
	err := s.db.QueryRowContext(r.Context(), `SELECT token, test FROM apple_devices WHERE id = ? AND user_id = ?`, d.id, u.ID).Scan(&d.token, &d.test)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound()
	}
	if err != nil {
		return nil, err
	}
	err = s.apple.send(r.Context(), d, in, s.now())
	var known *apiErr
	switch {
	case err == nil, errors.As(err, &known), errors.Is(err, context.Canceled):
		return nil, err
	case errors.Is(err, errAppleGone):
		// Only this address: the app may have given a newer one meanwhile.
		_, _ = s.db.ExecContext(r.Context(), `DELETE FROM apple_devices WHERE id = ?`, d.id)
		return nil, notFound()
	}
	s.log.Warn("a notification did not reach Apple", "err", err) // no token or account in it
	return nil, &apiErr{502, "apple_unavailable", "The notification service of Apple did not take it"}
}

// appleSite tells an iPhone that the passkeys of this address may be used in the app.
func (s *Server) appleSite(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"webcredentials": map[string]any{"apps": []string{s.cfg.Apple.Team + "." + s.cfg.Apple.Bundle}},
	})
}
