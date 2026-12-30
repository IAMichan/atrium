package webaccess_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/webaccess"
)

// What the computer keeps to itself is out of reach of a browser, whatever that asks.
func TestTheComputerKeepsAMailboxToItself(t *testing.T) {
	t.Parallel()
	eng, _, srv := realAPI(t)
	remote := srv.Remote()
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		remote.ServeHTTP(w, r.WithContext(webaccess.WithVisitor(r.Context(), "phone")))
	})
	if err := eng.SetWebAccess(true); err != nil {
		t.Fatal(err)
	}
	if err := eng.SetWebMail(true); err != nil {
		t.Fatal(err)
	}
	const box = "mdemo-home"
	if _, out := ask(h, "GET", "/v1/mail/mailboxes", ""); !strings.Contains(out, box) {
		t.Fatalf("no such mailbox: %s", out)
	}
	if err := eng.SetWebHidden([]string{box, box}); err != nil {
		t.Fatal(err)
	}
	if got := eng.Status(t.Context()).WebHidden; len(got) != 1 || got[0] != box {
		t.Errorf("the status says %v", got)
	}
	check := func() {
		t.Helper()
		if code, out := ask(h, "GET", "/v1/mail/mailboxes", ""); code != 200 || strings.Contains(out, box) {
			t.Errorf("%d %s", code, out)
		}
		if code, out := ask(h, "GET", "/v1/web", ""); code != 200 || strings.Contains(out, `"id":"`+box) || !strings.Contains(out, `"mail":1`) {
			t.Errorf("%d %s", code, out)
		}
	}
	check()
	if code, _ := ask(h, "PUT", "/v1/sync/options", `{"web_hidden":[]}`); code != http.StatusForbidden {
		t.Errorf("a browser changes it: %d", code)
	}
	if code, _ := ask(h, "PUT", "/v1/web/hidden", `{"ids":[]}`); code != http.StatusNoContent {
		t.Errorf("its own choice: %d", code)
	}
	check()
	for _, typ := range []string{"mail.logo", "mail.photo"} {
		if _, ok := srv.EventFor(t.Context(), "phone", typ, map[string]string{"email": "a@example.com"}); ok {
			t.Errorf("%s goes out", typ)
		}
	}
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, func() *http.Request {
		r := httptest.NewRequest("GET", "/v1/mail/mailboxes", nil)
		r.Host = "127.0.0.1"
		r.Header.Set("Authorization", "Bearer a token of the test")
		return r
	}())
	if !strings.Contains(w.Body.String(), box) {
		t.Errorf("the app on the computer lost it: %s", w.Body)
	}
}

// What the app here keeps off phones and browsers still goes to the other computers of the person.
func TestTheAppKeepsAMailboxOffBrowsers(t *testing.T) {
	t.Parallel()
	eng, _, srv := realAPI(t)
	if err := eng.SetWebAccess(true); err != nil {
		t.Fatal(err)
	}
	if err := eng.SetWebMail(true); err != nil {
		t.Fatal(err)
	}
	const box, old = "mdemo-home", "mdemo-work"
	if err := eng.SetWebHidden([]string{old}); err != nil { // chosen in an earlier version
		t.Fatal(err)
	}
	app := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Host = "127.0.0.1"
		r.Header.Set("Authorization", "Bearer a token of the test")
		srv.Handler().ServeHTTP(w, r)
	})
	remote := srv.Remote()
	browser := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		remote.ServeHTTP(w, r.WithContext(webaccess.WithVisitor(r.Context(), "phone")))
	})
	computer := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		remote.ServeHTTP(w, r.WithContext(webaccess.WithComputer(webaccess.WithVisitor(r.Context(), "laptop"))))
	})
	gets := func(who string, h http.Handler, id string, want bool) {
		t.Helper()
		if code, out := ask(h, "GET", "/v1/mail/mailboxes", ""); code != 200 || strings.Contains(out, `"`+id+`"`) != want {
			t.Errorf("%s and %s: %d %.300s", who, id, code, out)
		}
	}
	keeps := func(h http.Handler, path, want string) {
		t.Helper()
		if _, out := ask(h, "GET", path, ""); !strings.Contains(out, `"keeps":`+want) {
			t.Errorf("%s has no %s: %.600s", path, want, out)
		}
	}
	keeps(app, "/v1/sync/shown", `["`+old+`"]`)
	if code, out := ask(app, "PUT", "/v1/sync/kept", `{"ids":["`+box+`","`+old+`"]}`); code != http.StatusNoContent {
		t.Fatalf("%d %s", code, out)
	}
	keeps(app, "/v1/sync/shown", `["`+box+`","`+old+`"]`)
	keeps(computer, "/v1/web", `["`+box+`","`+old+`"]`)
	gets("the browser", browser, box, false)
	gets("the browser", browser, old, false)
	gets("the computer", computer, box, true)
	gets("the computer", computer, old, false)
	gets("the app", app, box, true)

	// Another computer may choose too, but does not get at what this one keeps to itself.
	if code, out := ask(computer, "PUT", "/v1/web/kept", `{"ids":[]}`); code != http.StatusNoContent {
		t.Fatalf("%d %s", code, out)
	}
	gets("the browser", browser, box, true)
	gets("the browser", browser, old, false)
	gets("the computer", computer, old, false)
	for _, path := range []string{"/v1/web/kept", "/v1/sync/kept"} {
		if code, _ := ask(browser, "PUT", path, `{"ids":[]}`); code != http.StatusForbidden {
			t.Errorf("a browser changes %s: %d", path, code)
		}
	}
	if code, _ := ask(app, "PUT", "/v1/sync/kept", `{"id":"nobody","ids":[]}`); code != http.StatusBadRequest {
		t.Errorf("a computer that does not show here: %d", code)
	}

	// The app here takes it all back.
	if code, out := ask(app, "PUT", "/v1/sync/kept", `{"ids":[]}`); code != http.StatusNoContent {
		t.Fatalf("%d %s", code, out)
	}
	gets("the browser", browser, old, true)
	gets("the computer", computer, old, true)
	keeps(app, "/v1/sync/shown", `[]`)
	if left := eng.WebHidden(); len(left) != 0 {
		t.Errorf("still there: %v", left)
	}
}

// What the app on this computer does not show is still there for a browser.
func TestTheAppLeavesAMailboxOut(t *testing.T) {
	t.Parallel()
	eng, _, srv := realAPI(t)
	if err := eng.SetWebAccess(true); err != nil {
		t.Fatal(err)
	}
	if err := eng.SetWebMail(true); err != nil {
		t.Fatal(err)
	}
	app := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Host = "127.0.0.1"
		r.Header.Set("Authorization", "Bearer a token of the test")
		srv.Handler().ServeHTTP(w, r)
	})
	const box = "mdemo-home"
	if code, out := ask(app, "PUT", "/v1/sync/shown", `{"ids":["`+box+`"]}`); code != http.StatusNoContent {
		t.Fatalf("%d %s", code, out)
	}
	for _, path := range []string{"/v1/mail/mailboxes", "/v1/mail/messages"} {
		if code, out := ask(app, "GET", path, ""); code != 200 || strings.Contains(out, box) || !strings.Contains(out, "mdemo-") {
			t.Errorf("%s: %d %.300s", path, code, out)
		}
		if _, out := ask(srv.Remote(), "GET", path, ""); !strings.Contains(out, box) {
			t.Errorf("a browser lost it in %s", path)
		}
	}
	// The window needs all of them: a web mailbox that is missing loses its sign-in.
	var boxes []struct {
		ID     string
		Hidden bool
	}
	_, out := ask(app, "GET", "/v1/mail/mailboxes?hidden=1", "")
	if err := json.Unmarshal([]byte(out), &boxes); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, b := range boxes {
		if b.Hidden != (b.ID == box) {
			t.Errorf("%s: %v", b.ID, b.Hidden)
		}
		found = found || b.ID == box
	}
	if !found {
		t.Error("it is not in the list with all of them")
	}
	if _, out := ask(app, "GET", "/v1/sync/shown", ""); !strings.Contains(out, `"ids":["`+box+`"]`) || strings.Count(out, `"id":"`+box+`"`) != 1 {
		t.Errorf("the map does not have it: %.400s", out)
	}
	if code, _ := ask(srv.Remote(), "PUT", "/v1/sync/shown", `{"ids":[]}`); code != http.StatusForbidden {
		t.Errorf("a browser changes it: %d", code)
	}
	ask(app, "PUT", "/v1/sync/shown", `{"ids":[]}`)
	if _, out := ask(app, "GET", "/v1/mail/mailboxes", ""); !strings.Contains(out, box) {
		t.Error("it does not come back")
	}
}
