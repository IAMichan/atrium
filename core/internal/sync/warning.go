package sync

import (
	"encoding/json"
	"strconv"
)

// Kinds of Warning.
const (
	// WarnRollback: the server showed an account revision older than this device
	// saw before, with no restore announced. Syncing is paused until the person
	// decides to go on.
	WarnRollback = "rollback"
	// WarnStaleRecords: the server sent older versions of items than this device
	// already had. They were ignored and the server is corrected.
	WarnStaleRecords = "stale_records"
	// WarnUnreadableLeft: records of the account that this device cannot open were
	// left out when the key was replaced. They were not made by a device that had
	// the key (or are damaged), so nothing readable is lost.
	WarnUnreadableLeft = "unreadable_left"
	// WarnTooLarge: something is larger than the server takes, so it stays on this device.
	WarnTooLarge = "too_large"
	// WarnKeyReplaced: a new data key counts whose answer got lost, so nobody saw its recovery key.
	WarnKeyReplaced = "key_replaced"
)

// tooLarge names what does not sync.
func tooLarge(typ string) string {
	switch typ {
	case typeBackground:
		return "A chat background is too large to sync, so it stays on this computer."
	case "photo":
		return "A photo that you chose for a chat is too large to sync, so it stays on this computer."
	case "sch":
		return "A scheduled message is too large to sync, so your other computers do not show it."
	case "set":
		return "A setting is too large to sync, so it stays on this computer. Long lists, such as many text snippets, can cause this."
	}
	return "Something is too large to sync, so it stays on this computer."
}

// Warning is something the person must be told about the server. It stays
// until they accept it.
type Warning struct {
	Kind    string `json:"kind"`
	Message string `json:"message"`
	At      int64  `json:"at"`
}

func (e *Engine) raise(kind, msg string) {
	w := Warning{Kind: kind, Message: msg, At: e.Now().UnixMilli()}
	b, _ := json.Marshal(w)
	e.warnMu.Lock()
	// A rollback outranks stale records.
	if cur := e.loadWarning(); cur != nil && cur.Kind == WarnRollback && kind != WarnRollback {
		e.warnMu.Unlock()
		return
	}
	_ = e.st.setMeta("warning", string(b))
	e.warnMu.Unlock()
	e.publishStatus()
}

func (e *Engine) loadWarning() *Warning {
	s := e.st.meta("warning")
	if s == "" {
		return nil
	}
	var w Warning
	if json.Unmarshal([]byte(s), &w) != nil {
		return nil
	}
	return &w
}

func (e *Engine) warning() *Warning {
	e.warnMu.Lock()
	defer e.warnMu.Unlock()
	return e.loadWarning()
}

// AcceptWarning clears the warning. After a rollback it also accepts the state
// the server shows now as the new baseline and lets syncing go on.
func (e *Engine) AcceptWarning() {
	e.mu.Lock()
	e.warnMu.Lock()
	if w := e.loadWarning(); w != nil && w.Kind == WarnRollback {
		_ = e.st.setMeta("high_rev", "0")
	}
	_ = e.st.setMeta("warning", "")
	e.warnMu.Unlock()
	e.mu.Unlock()
	e.smu.Lock()
	if e.status.State == StateError {
		e.status.State, e.status.Error = StateOffline, ""
	}
	e.smu.Unlock()
	e.publishStatus()
	e.Kick()
}

func (e *Engine) highRev() int64 {
	n, _ := strconv.ParseInt(e.st.meta("high_rev"), 10, 64)
	return n
}

func (e *Engine) setHighRev(rev int64) {
	if rev > e.highRev() {
		_ = e.st.setMeta("high_rev", strconv.FormatInt(rev, 10))
	}
}
