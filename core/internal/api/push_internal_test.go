package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/IAMichan/atrium/core/internal/events"
	"github.com/IAMichan/atrium/core/internal/push"
	"github.com/IAMichan/atrium/core/internal/store"
	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// Notifications belong to the sign-in that asks for them, whatever the request says.
func TestNotificationsBelongToTheRealSignIn(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "atrium.db"), events.NewHub())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	s := &Server{Options: Options{Push: &push.Service{Store: st}}}
	const endpoint = "https://fcm.googleapis.com/fcm/send/abc"
	for _, x := range []struct{ name, visitor, want string }{
		{"the server says who it is", "browser", "browser"},
		{"an older server", "", "in the request"},
	} {
		in := push.Device{Endpoint: endpoint, Session: "in the request"}
		in.Keys.P256dh = base64.RawURLEncoding.EncodeToString(make([]byte, 65))
		in.Keys.Auth = base64.RawURLEncoding.EncodeToString(make([]byte, 16))
		raw, _ := json.Marshal(in)
		r := httptest.NewRequest("PUT", "/v1/push/devices", bytes.NewReader(raw))
		r.Header.Set("Content-Type", "application/json")
		if _, err := s.putPushDevice(httptest.NewRecorder(), r.WithContext(webaccess.WithVisitor(ctx, x.visitor))); err != nil {
			t.Fatal(x.name, err)
		}
		if d, err := s.Push.Has(ctx, endpoint); err != nil || d == nil || d.Session != x.want {
			t.Errorf("%s: %+v, %v", x.name, d, err)
		}
	}
}
