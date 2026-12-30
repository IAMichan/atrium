package secret

import (
	"cmp"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/IAMichan/atrium/core/internal/vault"
)

// State is where the core remembers things (store.Store).
type State interface {
	CoreState(ctx context.Context, name string) (string, error)
	SetCoreState(ctx context.Context, name, value string) error
}

const (
	ringState = "secrets:ring"
	// lostState keeps a ring that the key of this computer does not open, such as after a backup of
	// another computer was put back, for when that key comes back.
	lostState = "secrets:lost"
)

// Own is a key pair of the person, and when it was made in milliseconds.
type Own struct {
	Key  Key
	Made int64
}

type storedKey struct {
	Key  []byte `json:"key"`
	Made int64  `json:"made"`
}

// Ring has the key pairs of the person, sealed with the key in the keychain. Mostly it is one. Two
// computers that both had one before they got the same account have both afterwards.
type Ring struct {
	State State
	Vault *vault.Vault

	mu      sync.Mutex
	changed func()
}

// OnChange sets what hears of a new key: the sync sends it to the other devices.
func (r *Ring) OnChange(fn func()) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.changed = fn
}

// Keys gives the key pairs, the oldest first: every device puts the same one in front. There are none
// before the person used secrets.
func (r *Ring) Keys(ctx context.Context) ([]Own, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	keys, _, err := r.load(ctx)
	return keys, err
}

// Ready is Keys, and makes a first key when there is none.
func (r *Ring) Ready(ctx context.Context) ([]Own, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	keys, lost, err := r.load(ctx)
	if err != nil || len(keys) > 0 {
		return keys, err
	}
	keys = []Own{{NewKey(), time.Now().UnixMilli()}}
	return keys, r.save(ctx, keys, lost)
}

// Add puts keys of another device on the ring.
func (r *Ring) Add(ctx context.Context, more ...Own) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	keys, lost, err := r.load(ctx)
	if err != nil {
		return err
	}
	had := len(keys)
	for _, one := range more {
		if !slices.ContainsFunc(keys, func(o Own) bool { return o.Key.Public() == one.Key.Public() }) {
			keys = append(keys, one)
		}
	}
	if len(keys) == had {
		return nil
	}
	return r.save(ctx, keys, lost)
}

func (r *Ring) load(ctx context.Context) (keys []Own, lost string, err error) {
	raw, err := r.State.CoreState(ctx, ringState)
	if err != nil || raw == "" {
		return nil, "", err
	}
	sealed, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, raw, nil
	}
	plain, err := r.Vault.Open(sealed, ringState)
	if errors.Is(err, vault.ErrOpen) {
		return nil, raw, nil
	}
	if err != nil {
		return nil, "", err // a locked keychain: no reason for another key
	}
	var stored []storedKey
	if err = json.Unmarshal(plain, &stored); err != nil {
		return nil, "", err
	}
	for _, s := range stored {
		k, err := ParseKey(s.Key)
		if err != nil {
			return nil, "", err
		}
		keys = append(keys, Own{k, s.Made})
	}
	return keys, "", nil
}

func (r *Ring) save(ctx context.Context, keys []Own, lost string) error {
	slices.SortFunc(keys, func(a, b Own) int {
		return cmp.Or(cmp.Compare(a.Made, b.Made), cmp.Compare(a.Key.Public().String(), b.Key.Public().String()))
	})
	stored := make([]storedKey, len(keys))
	for i, k := range keys {
		stored[i] = storedKey{k.Key.Bytes(), k.Made}
	}
	plain, err := json.Marshal(stored)
	if err != nil {
		return err
	}
	sealed, err := r.Vault.Seal(plain, ringState)
	if err != nil {
		return err
	}
	if lost != "" {
		if err = r.State.SetCoreState(ctx, lostState, lost); err != nil {
			return err
		}
	}
	if err = r.State.SetCoreState(ctx, ringState, base64.StdEncoding.EncodeToString(sealed)); err != nil {
		return err
	}
	if r.changed != nil {
		r.changed()
	}
	return nil
}
