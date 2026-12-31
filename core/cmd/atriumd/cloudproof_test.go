package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	gosync "sync"
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/sync/crypt"
	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

// A sync server that starts to name another address for the cloud gets no key there, unless the person
// goes on after they were told.
func TestAnotherAddressGetsNoKey(t *testing.T) {
	ctx := context.Background()
	r, ts := newCloudRig(t)
	var mu gosync.Mutex
	at, got := r.cloud, ""
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		body, _ := io.ReadAll(q.Body)
		mu.Lock()
		got += string(body)
		mu.Unlock()
		_, _ = io.WriteString(w, `{"state":"locked"}`)
	}))
	defer other.Close()
	real, err := url.Parse(r.sync)
	if err != nil {
		t.Fatal(err)
	}
	proxy := httputil.NewSingleHostReverseProxy(real)
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.URL.Path != "/v1/auth" {
			proxy.ServeHTTP(w, q)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		_ = json.NewEncoder(w).Encode(proto.AuthInfo{Method: proto.MethodPassword, Cloud: at})
	}))
	defer front.Close()
	move := func(to string) { mu.Lock(); at = to; mu.Unlock() }
	sent := func() string { mu.Lock(); defer mu.Unlock(); return got }

	e := desk(t, front.URL, "alex")
	if err = e.CloudOn(ctx); err != nil {
		t.Fatal(err)
	}
	if err = e.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	r.restart(t, ts)
	move(other.URL)
	if _, err = e.KeepCloud(ctx); err == nil {
		t.Error("nobody was told")
	}
	if _, err = e.RotateKey(ctx, password); err != nil {
		t.Fatal(err)
	}
	if _, err = e.KeepCloud(ctx); err == nil {
		t.Error("nobody was told")
	}
	if err = e.CloudUnlock(ctx, true); err == nil || !strings.Contains(err.Error(), other.URL) {
		t.Errorf("the person is not told where it goes: %v", err)
	}
	if s := sent(); s != "" {
		t.Fatalf("it got %s", s)
	}
	// Back at the known address everything goes on, with the new key.
	move(r.cloud)
	if _, err = e.KeepCloud(ctx); err != nil {
		t.Fatal(err)
	}
	if err = e.CloudOn(ctx); err != nil || cloudState(t, e).State != proto.CloudOn {
		t.Fatal(err)
	}
	// The person who does it twice moves along.
	move(other.URL)
	if err = e.CloudOn(ctx); err == nil || sent() != "" {
		t.Fatal("the first time only tells", err)
	}
	if err = e.CloudOn(ctx); err != nil || !strings.Contains(sent(), "data_key") {
		t.Fatal(err)
	}
	if _, err = e.KeepCloud(ctx); err != nil {
		t.Error("the new address is not known", err)
	}
}

func post(t *testing.T, address, method, token string, in any) (int, string) {
	t.Helper()
	b, _ := json.Marshal(in)
	req, _ := http.NewRequest(method, address, bytes.NewReader(b))
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	var out proto.Error
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out.Code
}

// A session and the key of the folder are not enough to give the folder to another key.
func TestTheOldKeyAgreesWithANewOne(t *testing.T) {
	ctx := context.Background()
	r, ts := newCloudRig(t)
	e := desk(t, r.sync, "alex")
	if err := e.CloudOn(ctx); err != nil {
		t.Fatal(err)
	}
	l := e.WebLogin()
	id := cloudID(l.UserID)
	old, next := l.DataKey, crypt.NewDataKey()
	move := func(from, to []byte, sign bool) (int, string) {
		t.Helper()
		in := proto.CloudKeyRequest{Old: crypt.CloudKey(from), New: crypt.CloudKey(to)}
		if sign {
			in.ProofKey = crypt.ProofKey(to)
			in.OldSig = crypt.ProofSign(from, []byte(l.UserID), proto.CloudMoveAction, proto.CloudMoveBind(in.New, in.ProofKey))
		}
		return post(t, r.cloud+"/v1/cloud/key", "POST", l.Token, in)
	}
	has := func(key []byte) bool {
		t.Helper()
		f, err := readFolderKey(r.c.keyFile(id))
		if err != nil {
			t.Fatal(err)
		}
		return f.open(id, crypt.CloudKey(key)) != nil
	}
	if code, why := move(old, next, false); code != 409 || why != "old_key_waits" || !has(old) {
		t.Fatalf("without a signature: %d %s", code, why)
	}
	// Turning it on with a key of one's own is the same question.
	f, err := readFolderKey(r.c.keyFile(id))
	if err != nil {
		t.Fatal(err)
	}
	bad := crypt.ProofSign(next, []byte(l.UserID), proto.CloudMoveAction, proto.CloudMoveBind(crypt.CloudKey(next), crypt.ProofKey(next)))
	if err = r.c.mayMove(id, l.UserID, f, crypt.CloudKey(next), crypt.ProofKey(next), bad, time.Now()); err != errMoveWaits {
		t.Fatal("signed by the new key itself:", err)
	}
	if code, why := move(old, next, true); code != 200 || !has(next) || has(old) {
		t.Fatalf("signed: %d %s", code, why)
	}

	// An older app is not kept out for good: after waiting its key counts, and it can go on like that.
	third, fourth := crypt.NewDataKey(), crypt.NewDataKey()
	if code, _ := move(next, third, false); code != 409 {
		t.Fatal(code)
	}
	late := func(back time.Duration) {
		t.Helper()
		f, err := readFolderKey(r.c.keyFile(id))
		if err != nil {
			t.Fatal(err)
		}
		p, err := r.c.moveProof(id, f)
		if err != nil || p == nil {
			t.Fatal(p, err)
		}
		p.Since = time.Now().Add(-back).UnixMilli()
		if err = p.write(r.c.proofFile(id)); err != nil {
			t.Fatal(err)
		}
	}
	late(moveWait - time.Hour)
	r.restart(t, ts)
	if code, _ := move(next, fourth, false); code != 409 { // another key waits from the start
		t.Fatal(code)
	}
	late(moveWait + time.Hour)
	if code, _ := move(next, third, false); code != 409 {
		t.Fatal(code)
	}
	late(moveWait + time.Hour)
	if code, why := move(next, third, false); code != 200 || !has(third) {
		t.Fatalf("it is locked out: %d %s", code, why)
	}
	if code, why := move(third, fourth, false); code != 200 || !has(fourth) {
		t.Fatalf("an account of older apps: %d %s", code, why)
	}
}

// A folder from before there were signatures goes on, and has one once an app gave its key back. What
// an older version of the service did in between does not get in the way.
func TestAFolderFromBeforeSignatures(t *testing.T) {
	ctx := context.Background()
	r, ts := newCloudRig(t)
	e := desk(t, r.sync, "alex")
	if err := e.CloudOn(ctx); err != nil {
		t.Fatal(err)
	}
	if err := e.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	id := cloudID(e.WebLogin().UserID)
	proof := filepath.Join(r.dir, id+".proof")
	if err := os.Remove(proof); err != nil {
		t.Fatal(err)
	}
	signs := func() bool {
		t.Helper()
		f, err := readFolderKey(r.c.keyFile(id))
		if err != nil {
			t.Fatal(err)
		}
		p, err := r.c.moveProof(id, f)
		if err != nil {
			t.Fatal(err)
		}
		return p != nil && bytes.Equal(p.Key, crypt.ProofKey(e.WebLogin().DataKey))
	}
	r.restart(t, ts)
	if s, err := e.KeepCloud(ctx); err != nil || s.State != proto.CloudOn || !signs() {
		t.Fatalf("%+v %v", s, err)
	}
	if _, err := e.RotateKey(ctx, password); err != nil {
		t.Fatal(err)
	}
	if !signs() {
		t.Fatal("the new key does not sign")
	}
	// An older service sealed the folder again and left the file as it was.
	was := e.WebLogin().DataKey
	f, err := readFolderKey(r.c.keyFile(id))
	if err != nil {
		t.Fatal(err)
	}
	f.Sealed = sealKey(id, crypt.CloudKey(was), f.open(id, crypt.CloudKey(was)))
	if err = f.write(r.c.keyFile(id)); err != nil {
		t.Fatal(err)
	}
	if signs() {
		t.Fatal("it goes with another key")
	}
	if err = e.CloudOn(ctx); err != nil || !signs() {
		t.Fatal(err)
	}
	if err = e.CloudOff(ctx); err != nil {
		t.Fatal(err)
	}
	until(t, "everything is gone", func() bool { left, _ := os.ReadDir(r.dir); return len(left) == 0 })
}
