package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"time"

	"github.com/IAMichan/atrium/core/internal/atrest"
	"github.com/IAMichan/atrium/core/internal/sync/crypt"
	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

// When the key of an account is replaced, its folder here gets the new key in the place of the old one.
// Which account asks for that is something the sync server says, so that alone is not enough: the old
// key has to agree. An app does that with a signature, and accounts/<id>.proof has the public key that
// it is checked with. An account has that file once an app that signs was here.
//
// Another app of the same account can be older and replace the key without signing. Its chats must not
// be lost, so that is still possible, but only after moveWait.

// moveWait is well within keepStopped, after which the folder goes.
const moveWait = 3 * 24 * time.Hour

var errMoveWaits = &cloudError{409, "old_key_waits", "The key of your account was replaced by an older version of Atrium. The Cloud goes on with the new key after 3 days. Update Atrium on all your computers. If another computer had the old key, open Atrium there: then it goes on at once."}

type moveProof struct {
	Key []byte `json:"key"` // crypt.ProofKey
	// Of is the hash of the sealed key of the folder that Key goes with. When an older version of this
	// service replaced that one, this file says nothing any more.
	Of []byte `json:"of"`
	// For is the hash of a new key that asks for the place without a signature, since Since.
	For   []byte `json:"for,omitempty"`
	Since int64  `json:"since,omitempty"`
}

func (c *cloudServer) proofFile(id string) string { return c.path(id) + ".proof" }

func hashed(b []byte) []byte { h := sha256.Sum256(b); return h[:] }

// moveProof gives nil when no signature can be asked for.
func (c *cloudServer) moveProof(id string, f *folderKey) (*moveProof, error) {
	raw, err := os.ReadFile(c.proofFile(id))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var p moveProof
	if json.Unmarshal(raw, &p) != nil || len(p.Key) != 32 || !crypt.Equal(p.Of, hashed(f.Sealed)) {
		return nil, nil
	}
	return &p, nil
}

func (p *moveProof) write(path string) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	return atrest.Replace(path, raw)
}

// setProof notes which key signs for the folder from now on. Without one nothing does.
func (c *cloudServer) setProof(id string, f *folderKey, key []byte) error {
	if len(key) != 32 {
		if err := os.Remove(c.proofFile(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	return (&moveProof{Key: key, Of: hashed(f.Sealed)}).write(c.proofFile(id))
}

// firstProof is setProof for a folder from before there were signatures. It never replaces one.
func (c *cloudServer) firstProof(id string, f *folderKey, key []byte) error {
	if p, err := c.moveProof(id, f); err != nil || p != nil || len(key) != 32 {
		return err
	}
	return c.setProof(id, f, key)
}

// mayMove says whether the new key takes the place of the old one, which the caller has seen open the
// folder. a.mu is held.
func (c *cloudServer) mayMove(id, user string, f *folderKey, cloudKey, proofKey, sig []byte, now time.Time) error {
	p, err := c.moveProof(id, f)
	if err != nil || p == nil {
		return err
	}
	if len(proofKey) == 32 && crypt.ProofVerify(p.Key, []byte(user), proto.CloudMoveAction, proto.CloudMoveBind(cloudKey, proofKey), sig) {
		return nil
	}
	if want := hashed(cloudKey); !crypt.Equal(p.For, want) || p.Since > now.UnixMilli() {
		p.For, p.Since = want, now.UnixMilli()
		if err = p.write(c.proofFile(id)); err != nil {
			return err
		}
		c.log.Warn().Str("account", id).Msg("A new key without a signature of the old one asks for the folder, so it waits")
	}
	if now.Sub(time.UnixMilli(p.Since)) < moveWait {
		return errMoveWaits
	}
	c.log.Warn().Str("account", id).Msg("The folder goes to a new key without a signature of the old one, after waiting")
	return nil
}
