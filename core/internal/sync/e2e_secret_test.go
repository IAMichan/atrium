package sync_test

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	skey "github.com/IAMichan/atrium/core/internal/secret"
)

func (d *device) keys() (out []skey.Key) {
	d.t.Helper()
	ring, err := d.ring.Keys(context.Background())
	if err != nil {
		d.t.Fatal(err)
	}
	for _, o := range ring {
		out = append(out, o.Key)
	}
	return out
}

func encoded(k skey.Key) string { return base64.StdEncoding.EncodeToString(k.Bytes()) }

func publics(keys []skey.Key) (out []string) {
	for _, k := range keys {
		out = append(out, k.Public().String())
	}
	return out
}

// What somebody sent to one computer of the person opens on every other one.
func TestEveryDeviceCanReadTheSecrets(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	e := newServer(t, nil)
	a, b := newDevice(t, "alpha", "bob"), newDevice(t, "beta", "bob")
	signUp(t, e, a)
	// Both had a key before they were of one account.
	for _, d := range []*device{a, b} {
		if _, err := d.ring.Ready(ctx); err != nil {
			t.Fatal(err)
		}
	}
	first := a.keys()[0]
	signIn(t, e, b, pass1)
	settle(a, b)
	if x, y := publics(a.keys()), publics(b.keys()); len(x) != 2 || !slices.Equal(x, y) {
		t.Fatalf("alpha has %v, beta %v", x, y)
	}
	line, err := skey.Seal(skey.NewKey(), []skey.Public{first.Public()}, "for alpha")
	if err != nil {
		t.Fatal(err)
	}
	wire, _ := skey.Read(line)
	if text, _, err := skey.Open(b.keys(), wire); err != nil || text != "for alpha" {
		t.Errorf("beta reads %q: %v", text, err)
	}

	// A new data key does not lose them.
	if _, err = a.eng.RotateKey(ctx, pass1); err != nil {
		t.Fatal(err)
	}
	a.sync()
	c := newDevice(t, "gamma", "bob")
	signIn(t, e, c, pass1)
	settle(a, c)
	if x, y := publics(a.keys()), publics(c.keys()); len(x) != 2 || !slices.Equal(x, y) {
		t.Errorf("after a new data key: alpha has %v, gamma %v", x, y)
	}

	// Private keys are nowhere on the disk as they are.
	err = filepath.WalkDir(a.dir, func(path string, f os.DirEntry, err error) error {
		if err != nil || f.IsDir() {
			return err
		}
		raw, err := os.ReadFile(path)
		if err == nil && (strings.Contains(string(raw), string(first.Bytes())) || strings.Contains(string(raw), encoded(first))) {
			t.Errorf("%s has a private key", filepath.Base(path))
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}
