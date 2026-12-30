// Package secret makes messages that only Atrium can read. The network, the phone and every other
// app see one line for people and below it a line of letters and digits.
//
// Every person has a key pair (X25519). The public half goes to the others as a message, a card. A
// secret is encrypted once with a key of its own (ChaCha20-Poly1305), and that key is sealed for each
// person who may read it. The sealing uses a new key pair and that of the sender, like the
// authenticated mode of HPKE (RFC 9180, DHKEM with HKDF-SHA256): only the receiver can open it, and
// the receiver knows whose key made it. There are no home-made primitives here, only composition.
//
// Not hidden: that it is a secret, who sent it when, for how many people it is and about how long it
// is. There is no forward secrecy: whoever gets a private key can read the older secrets for it.
package secret

import (
	"cmp"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"golang.org/x/crypto/chacha20poly1305"
)

// What a message of Atrium is, see Wire.
const (
	KindSecret = "secret"
	KindKey    = "key" // the public key of the sender
	KindAsk    = "ask" // the same, and it asks for that of the others
)

const (
	version = "1"
	keySize = 32
	tagSize = chacha20poly1305.Overhead
	wrapped = keySize + tagSize
	header  = 2*keySize + 1
	block   = 64
	// MaxPeople is how many keys a secret can be sealed for.
	MaxPeople = 100
	// MaxText is the longest secret in bytes: enough for a certificate or a file with settings.
	MaxText = 16 << 10
)

var (
	// ErrNotForYou says that none of the keys here opens it.
	ErrNotForYou = errors.New("secret: not for this key")
	// ErrDamaged says that something in it was changed or left out.
	ErrDamaged = errors.New("secret: damaged")
	// ErrNewer says that a newer Atrium made it.
	ErrNewer = errors.New("secret: made by a newer version")
)

// The alphabet has no character that a network takes for formatting, a link or an emoji.
var b64 = base64.RawStdEncoding

// Public is the half of a key that everybody may have.
type Public [keySize]byte

func (p Public) String() string { return b64.EncodeToString(p[:]) }

// ParsePublic reads what String wrote.
func ParsePublic(s string) (p Public, ok bool) {
	raw, err := b64.DecodeString(s)
	if err != nil || len(raw) != keySize {
		return p, false
	}
	return Public(raw), true
}

// Key is a whole key pair.
type Key struct{ priv *ecdh.PrivateKey }

// NewKey makes one.
func NewKey() Key {
	k, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		panic(err) // no randomness
	}
	return Key{k}
}

// ParseKey reads what Bytes gave.
func ParseKey(raw []byte) (Key, error) {
	k, err := ecdh.X25519().NewPrivateKey(raw)
	return Key{k}, err
}

// Bytes is the private half. It never leaves the devices of the person unsealed.
func (k Key) Bytes() []byte { return k.priv.Bytes() }

// Public is the half for others.
func (k Key) Public() Public { return Public(k.priv.PublicKey().Bytes()) }

func (k Key) shared(with Public) ([]byte, error) {
	pub, err := ecdh.X25519().NewPublicKey(with[:])
	if err != nil {
		return nil, err
	}
	return k.priv.ECDH(pub) // refuses a key that gives the same answer for everybody
}

// wrapKey is the key that seals the key of a secret for one person. The two shared secrets are made
// with the new key pair and with that of the sender.
func wrapKey(fresh, static []byte, eph, from, to Public) ([]byte, error) {
	info := "atrium-secret/" + version + "/wrap|" + string(eph[:]) + string(from[:]) + string(to[:])
	return hkdf.Key(sha256.New, slices.Concat(fresh, static), nil, info, keySize)
}

// seal and open use every key for one message only, so the nonce can be zero.
func seal(key, plain, about []byte) ([]byte, error) {
	a, err := chacha20poly1305.New(key)
	if err != nil {
		return nil, err
	}
	return a.Seal(nil, make([]byte, a.NonceSize()), plain, about), nil
}

func open(key, sealed, about []byte) ([]byte, error) {
	a, err := chacha20poly1305.New(key)
	if err != nil {
		return nil, err
	}
	return a.Open(nil, make([]byte, a.NonceSize()), sealed, about)
}

func aboutText(head []byte) []byte { return append([]byte("atrium-secret/"+version+"/text|"), head...) }

// aboutWrap binds the text to the seal of every person. Without it somebody who may read a secret
// could give the others another text in the name of the sender.
func aboutWrap(head, text []byte) []byte {
	h := sha256.New()
	h.Write([]byte("atrium-secret/" + version + "/for|"))
	h.Write(head)
	h.Write(text)
	return h.Sum(nil)
}

func pad(text string) []byte {
	out := append(binary.BigEndian.AppendUint32(nil, uint32(len(text))), text...)
	if rem := len(out) % block; rem != 0 {
		out = append(out, make([]byte, block-rem)...)
	}
	return out
}

func unpad(raw []byte) (string, error) {
	if len(raw) < 4 {
		return "", ErrDamaged
	}
	n := binary.BigEndian.Uint32(raw)
	if uint64(n) > uint64(len(raw)-4) {
		return "", ErrDamaged
	}
	return string(raw[4 : 4+n]), nil
}

// Seal encrypts a text of from for everybody in to, and returns the line for the message.
func Seal(from Key, to []Public, text string) (string, error) {
	to = slices.Clone(to)
	// Sorted, so that the place says nothing about who it is for.
	slices.SortFunc(to, func(a, b Public) int { return cmp.Compare(string(a[:]), string(b[:])) })
	to = slices.Compact(to)
	if len(to) == 0 || len(to) > MaxPeople {
		return "", fmt.Errorf("secret: %d people", len(to))
	}
	if len(text) > MaxText {
		return "", errors.New("secret: too long")
	}
	fresh, key := NewKey(), make([]byte, keySize)
	if _, err := rand.Read(key); err != nil {
		return "", err
	}
	eph, me := fresh.Public(), from.Public()
	head := append(slices.Concat(eph[:], me[:]), byte(len(to)))
	body, err := seal(key, pad(text), aboutText(head))
	if err != nil {
		return "", err
	}
	out, about := slices.Clone(head), aboutWrap(head, body)
	for _, p := range to {
		one, err := fresh.shared(p)
		if err != nil {
			return "", err
		}
		two, err := from.shared(p)
		if err != nil {
			return "", err
		}
		wrap, err := wrapKey(one, two, eph, me, p)
		if err != nil {
			return "", err
		}
		sealed, err := seal(wrap, key, about)
		if err != nil {
			return "", err
		}
		out = append(out, sealed...)
	}
	return line(KindSecret, append(out, body...)), nil
}

// Size is how many characters the line of a secret of n bytes for so many people has.
func Size(n, people int) int {
	body := (n + 4 + block - 1) / block * block
	return len(prefix(KindSecret)) + b64.EncodedLen(header+people*wrapped+body+tagSize)
}

// Room is how many bytes of text fit in a message of limit characters, 0 for no limit.
func Room(limit, people int) int {
	if limit <= 0 {
		return MaxText
	}
	most := b64.DecodedLen(limit-len(prefix(KindSecret))) - header - people*wrapped - tagSize
	return min(max(most/block*block-4, 0), MaxText)
}

// Open reads a secret with one of the keys, and tells whose key made it.
func Open(keys []Key, w Wire) (text string, from Public, err error) {
	if w.Version != version {
		return "", from, ErrNewer
	}
	raw := w.data
	if w.Kind != KindSecret || len(raw) < header {
		return "", from, ErrDamaged
	}
	eph, n := Public(raw[:keySize]), int(raw[header-1])
	from = Public(raw[keySize : 2*keySize])
	if n == 0 || len(raw) < header+n*wrapped+block+tagSize {
		return "", from, ErrDamaged
	}
	head, wraps, body := raw[:header], raw[header:header+n*wrapped], raw[header+n*wrapped:]
	about := aboutWrap(head, body)
	for _, k := range keys {
		one, err := k.shared(eph)
		if err != nil {
			return "", from, ErrDamaged
		}
		two, err := k.shared(from)
		if err != nil {
			return "", from, ErrDamaged
		}
		wrap, err := wrapKey(one, two, eph, from, k.Public())
		if err != nil {
			return "", from, err
		}
		for sealed := range slices.Chunk(wraps, wrapped) {
			key, err := open(wrap, sealed, about)
			if err != nil {
				continue
			}
			plain, err := open(key, body, aboutText(head))
			if err != nil {
				return "", from, ErrDamaged
			}
			text, err = unpad(plain)
			return text, from, err
		}
	}
	return "", from, ErrNotForYou
}

// Card is the line that gives others the public key of the sender, and with ask asks for theirs.
func Card(p Public, ask bool) string {
	if ask {
		return line(KindAsk, p[:])
	}
	return line(KindKey, p[:])
}

func prefix(kind string) string { return "atrium-" + kind + "/" + version + "/" }

func line(kind string, data []byte) string { return prefix(kind) + b64.EncodeToString(data) }

// Wire is what Atrium reads in a message.
type Wire struct {
	Kind    string
	Version string
	// Line is the part for Atrium, without the line for people above it.
	Line string
	data []byte
}

// The version is part of it, so that this Atrium also knows a secret that it is too old for.
var wireLine = regexp.MustCompile(`(?:^|\s)(atrium-(secret|key|ask)/([0-9]{1,3})/([A-Za-z0-9+/]+))$`)

// Read finds what Atrium wrote in the text of a message.
func Read(text string) (w Wire, ok bool) {
	if !strings.Contains(text, "atrium-") {
		return w, false
	}
	m := wireLine.FindStringSubmatch(strings.TrimSpace(text))
	if m == nil {
		return w, false
	}
	w = Wire{Kind: m[2], Version: m[3], Line: m[1]}
	w.data, _ = b64.DecodeString(m[4]) // what is damaged does not open
	return w, true
}

// Key is the public key on a card.
func (w Wire) Key() (p Public, ok bool) {
	if w.Version != version || w.Kind == KindSecret || len(w.data) != keySize {
		return p, false
	}
	return Public(w.data), true
}

// From is the key that a secret says it was made with. Only Open proves it.
func (w Wire) From() (p Public, ok bool) {
	if w.Version != version || w.Kind != KindSecret || len(w.data) < header {
		return p, false
	}
	return Public(w.data[keySize : 2*keySize]), true
}

// Code is what two people compare to be sure that nobody sits between them: the same 60 digits on
// both sides. Each key has 30 of its own, so a key that fits cannot be searched for with a pair.
func Code(a, b Public) string {
	parts := []string{digits(a), digits(b)}
	slices.Sort(parts)
	return parts[0] + " " + parts[1]
}

func digits(p Public) string {
	h, err := hkdf.Key(sha256.New, p[:], nil, "atrium-secret/"+version+"/code", 30)
	if err != nil {
		panic(err) // only for a length that cannot be
	}
	groups := make([]string, 6)
	for i := range groups {
		n := binary.BigEndian.Uint64(append(make([]byte, 3), h[i*5:i*5+5]...))
		groups[i] = fmt.Sprintf("%05d", n%100000)
	}
	return strings.Join(groups, " ")
}
