package secret

import (
	"context"
	"encoding/base64"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/vault"
)

func read(t *testing.T, text string) Wire {
	t.Helper()
	w, ok := Read(text)
	if !ok {
		t.Fatalf("not seen as one of Atrium: %q", text)
	}
	return w
}

func TestOnlyThePeopleItIsForReadASecret(t *testing.T) {
	alice, bob, carol, eve := NewKey(), NewKey(), NewKey(), NewKey()
	const text = "  DB_PASSWORD=\"hunter2 *_~\"\r\n\ttab \U0001f511\n\n"
	line, err := Seal(alice, []Public{alice.Public(), bob.Public(), carol.Public(), bob.Public()}, text)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(line, "hunter2") || strings.ContainsAny(line, "*_~`:.<>") {
		t.Errorf("the line is not safe for a network: %s", line)
	}
	if len(line) != Size(len(text), 3) {
		t.Errorf("%d characters, Size says %d", len(line), Size(len(text), 3))
	}
	w := read(t, "Secret message, only Atrium can open it.\n"+line+"\n")
	for name, k := range map[string]Key{"alice": alice, "bob": bob, "carol": carol} {
		got, from, err := Open([]Key{eve, k}, w)
		if err != nil || got != text || from != alice.Public() {
			t.Errorf("%s reads %q from %s: %v", name, got, from, err)
		}
	}
	if _, _, err = Open([]Key{eve}, w); !errors.Is(err, ErrNotForYou) {
		t.Errorf("somebody else: %v", err)
	}
	if _, _, err = Open(nil, w); !errors.Is(err, ErrNotForYou) {
		t.Errorf("without a key: %v", err)
	}
}

// Every bit counts: also who made it and the seals of the others that share the text.
func TestAChangedSecretDoesNotOpen(t *testing.T) {
	alice, bob := NewKey(), NewKey()
	line, err := Seal(alice, []Public{bob.Public()}, "x")
	if err != nil {
		t.Fatal(err)
	}
	raw := read(t, line).data
	for i := range raw {
		bad := slices.Clone(raw)
		bad[i] ^= 1
		// The highest bit of a public key means nothing, but it is in what is signed.
		if text, _, err := Open([]Key{bob}, Wire{Kind: KindSecret, Version: version, data: bad}); err == nil {
			t.Fatalf("byte %d changed and it still says %q", i, text)
		}
	}
	for n := range raw {
		if _, _, err := Open([]Key{bob}, Wire{Kind: KindSecret, Version: version, data: raw[:n]}); err == nil {
			t.Fatalf("it opens with only %d bytes", n)
		}
	}
}

// Bob may read what Alice wrote, and so has the key of the text. He cannot use it to tell Carol
// something else in the name of Alice.
func TestAReaderCannotWriteInTheNameOfTheSender(t *testing.T) {
	alice, bob, carol := NewKey(), NewKey(), NewKey()
	line, err := Seal(alice, []Public{bob.Public(), carol.Public()}, "the real text")
	if err != nil {
		t.Fatal(err)
	}
	raw := read(t, line).data
	head, wraps := raw[:header], raw[header:header+2*wrapped]
	eph, from := Public(raw[:keySize]), alice.Public()
	one, _ := bob.shared(eph)
	two, _ := bob.shared(from)
	wrap, _ := wrapKey(one, two, eph, from, bob.Public())
	var key []byte
	for sealed := range slices.Chunk(wraps, wrapped) {
		if got, err := open(wrap, sealed, aboutWrap(head, raw[header+2*wrapped:])); err == nil {
			key = got
		}
	}
	if key == nil {
		t.Fatal("bob cannot read it")
	}
	body, _ := seal(key, pad("another text"), aboutText(head))
	forged := Wire{Kind: KindSecret, Version: version, data: slices.Concat(head, wraps, body)}
	if text, _, err := Open([]Key{carol}, forged); err == nil {
		t.Errorf("carol reads %q as if alice wrote it", text)
	}
}

func TestRoomIsWhatFits(t *testing.T) {
	for _, limit := range []int{500, 1000, 2000, 4096, 65536} {
		for _, people := range []int{2, 3, 7} {
			n := Room(limit, people)
			if n > 0 && Size(n, people) > limit {
				t.Errorf("%d bytes for %d people do not fit in %d", n, people, limit)
			}
			if n > 0 && n < MaxText && Size(n+1, people) <= limit {
				t.Errorf("more than %d bytes for %d people fit in %d", n, people, limit)
			}
		}
	}
	if Room(0, 2) != MaxText || Room(100, 2) != 0 {
		t.Error("no limit, or no room at all")
	}
}

func TestReadKnowsWhatAtriumWrote(t *testing.T) {
	k := NewKey().Public()
	for _, ask := range []bool{false, true} {
		w := read(t, "A line for people\n"+Card(k, ask))
		if got, ok := w.Key(); !ok || got != k || (w.Kind == KindAsk) != ask {
			t.Errorf("card %v: %+v", ask, w)
		}
	}
	if w := read(t, "atrium-secret/2/AAAA"); w.Version != "2" {
		t.Errorf("a newer one: %+v", w)
	} else if _, _, err := Open(nil, w); !errors.Is(err, ErrNewer) {
		t.Errorf("a newer one: %v", err)
	}
	for _, text := range []string{
		"", "hello", "atrium-secret", "atrium-secret/1/", "see atrium-secret/1/AAAA for more", "xatrium-secret/1/AAAA",
		"atrium-other/1/AAAA", "https://example.org/atrium-secret/1/AAAA",
	} {
		if _, ok := Read(text); ok {
			t.Errorf("%q is an ordinary text", text)
		}
	}
}

func TestBothSidesSeeTheSameCode(t *testing.T) {
	a, b, c := NewKey().Public(), NewKey().Public(), NewKey().Public()
	if Code(a, b) != Code(b, a) || Code(a, b) == Code(a, c) || len(strings.Fields(Code(a, b))) != 12 {
		t.Errorf("%s / %s / %s", Code(a, b), Code(b, a), Code(a, c))
	}
}

type memory map[string]string

func (m memory) CoreState(_ context.Context, name string) (string, error) { return m[name], nil }
func (m memory) SetCoreState(_ context.Context, name, value string) error {
	m[name] = value
	return nil
}

func TestTheRingKeepsItsKeysSealed(t *testing.T) {
	ctx, state, told := context.Background(), memory{}, 0
	r := &Ring{State: state, Vault: vault.InMemory()}
	r.OnChange(func() { told++ })
	if keys, err := r.Keys(ctx); err != nil || len(keys) != 0 {
		t.Fatalf("a key before anybody asked: %v %v", keys, err)
	}
	first, err := r.Ready(ctx)
	if err != nil || len(first) != 1 {
		t.Fatal(first, err)
	}
	older := Own{NewKey(), first[0].Made - 1000}
	if err = r.Add(ctx, older, first[0]); err != nil {
		t.Fatal(err)
	}
	if err = r.Add(ctx, older); err != nil {
		t.Fatal(err)
	}
	keys, err := r.Ready(ctx)
	if err != nil || len(keys) != 2 || keys[0].Key.Public() != older.Key.Public() || told != 2 {
		t.Errorf("%d keys, told %d times: %v", len(keys), told, err)
	}
	if strings.Contains(state[ringState], base64.StdEncoding.EncodeToString(older.Key.Bytes())[:20]) {
		t.Error("a private key is stored in the clear")
	}

	// The ring of another computer does not open, and is not thrown away.
	was := state[ringState]
	r = &Ring{State: state, Vault: vault.InMemory()}
	if keys, err = r.Ready(ctx); err != nil || len(keys) != 1 || state[lostState] != was {
		t.Errorf("%d keys: %v", len(keys), err)
	}
}
