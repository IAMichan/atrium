package sync

import (
	"context"
	"encoding/base64"
	"encoding/json"

	"github.com/IAMichan/atrium/core/internal/secret"
	"github.com/IAMichan/atrium/core/internal/sync/crypt"
)

const (
	typeSecretKey   = "skey"
	secretField     = "v"
	metaSecretsScan = "secrets_scanned"
)

// secretDomain gives every device the key pairs for secrets, so each of them can read what was sent to
// the person. A key only comes: nothing takes it away, or what was made for it could not be read.
//
// The value of a record is sealed once more inside the record, as those of passDomain are: the state
// on the disk must not have a private key that is in the keychain everywhere else.
type secretDomain struct {
	e *Engine
	// fine has the sealed values that were looked at with this data key.
	fine map[string]string
	with string
}

type sealedSecretKey struct {
	Key  []byte `json:"key"`
	Made int64  `json:"made"`
}

func (*secretDomain) typ() string                          { return typeSecretKey }
func (*secretDomain) absent() int                          { return absentIgnore }
func (*secretDomain) firstMeta() string                    { return metaSecretsScan }
func (*secretDomain) remove(context.Context, string) error { return nil }

func (d *secretDomain) begin(context.Context) error {
	if key := string(d.e.creds.DataKey); d.fine == nil || key != d.with {
		d.fine, d.with = map[string]string{}, key
	}
	return nil
}

func (d *secretDomain) open(key string, raw json.RawMessage) (own secret.Own, ok bool) {
	text, ok := exact[string](raw)
	if !ok {
		return own, false
	}
	blob, err := base64.StdEncoding.DecodeString(text)
	if err != nil {
		return own, false
	}
	c := d.e.creds
	plain, err := crypt.OpenRecord(c.DataKey, c.UserID, typeSecretKey+"|"+key, blob)
	if err != nil {
		return own, false
	}
	var s sealedSecretKey
	if err = json.Unmarshal(plain, &s); err != nil {
		return own, false
	}
	k, err := secret.ParseKey(s.Key)
	if err != nil || k.Public().String() != key {
		return own, false
	}
	return secret.Own{Key: k, Made: s.Made}, true
}

func (d *secretDomain) scan(ctx context.Context) (map[string]map[string]json.RawMessage, error) {
	keys, err := d.e.Secrets.Keys(ctx)
	if err != nil {
		// A locked keychain is no reason to stop the sync of everything else.
		d.e.Log.Warn().Err(err).Msg("The keys for secrets could not be read for sync")
		return nil, nil
	}
	out := map[string]map[string]json.RawMessage{}
	c := d.e.creds
	for _, own := range keys {
		id := own.Key.Public().String()
		var last json.RawMessage
		if r := d.e.recs[typeSecretKey+"|"+id]; r != nil {
			last = r.Fields[secretField].A
		}
		if last == nil || d.fine[id] != string(last) {
			if _, ok := d.open(id, last); !ok { // new, or sealed with the data key of before
				last = jb(base64.StdEncoding.EncodeToString(crypt.SealRecord(c.DataKey, c.UserID, typeSecretKey+"|"+id, jb(sealedSecretKey{own.Key.Bytes(), own.Made}))))
			}
			d.fine[id] = string(last)
		}
		out[id] = map[string]json.RawMessage{secretField: last}
	}
	return out, nil
}

func (d *secretDomain) apply(ctx context.Context, items []item) (map[string][]string, error) {
	done := map[string][]string{}
	for _, it := range items {
		own, ok := d.open(it.key, it.vals[secretField])
		if !ok {
			continue // sealed with another data key: a device that has it sends it again
		}
		if err := d.e.Secrets.Add(ctx, own); err != nil {
			d.e.Log.Warn().Err(err).Msg("A key for secrets could not be stored")
			continue
		}
		done[it.key] = it.changed
	}
	return done, nil
}
