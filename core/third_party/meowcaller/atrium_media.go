package meowcaller

import (
	"fmt"

	waBinary "go.mau.fi/whatsmeow/binary"
)

// This file is of Atrium, see ATRIUM.md. It has when the media of a call may run, and what happens
// when that goes wrong.

// waitsForAnswer says whether this is a call that came in and that the user did not take yet. Nothing
// connects for it, whatever arrived already. Call it with engine.mu held.
func (m *engineCall) waitsForAnswer() bool {
	return m.direction == CallDirectionIncoming && !m.answered
}

// startAnswered lets the media of a call that the user took begin, with the key and relay that came
// before. What is still missing starts it when it arrives.
func (e *engine) startAnswered(callID string) {
	e.mu.Lock()
	if m := e.calls[callID]; m != nil {
		m.answered = true
	}
	e.mu.Unlock()
	e.maybeStartMedia(callID)
}

// onPeerRelay is onRelay for a relay in a message of the other side. While a call rings here it does
// not take the place of the one that is known, which normally came with the offer.
func (e *engine) onPeerRelay(callID string, data *waBinary.Node) {
	e.mu.Lock()
	m := e.calls[callID]
	keep := m != nil && m.waitsForAnswer() && m.relay != nil
	e.mu.Unlock()
	if !keep {
		e.onRelay(callID, data)
	}
}

// guardMedia is deferred in what runs for the media of one call. A panic there ends that call, and not
// the program with all networks. The log says what kind it was, not the value, which can have content.
func (e *engine) guardMedia(callID string, owner *engineCall) {
	if v := recover(); v != nil {
		e.c.log.Error().Str("call_id", callID).Str("kind", fmt.Sprintf("%T", v)).Msg("call media stopped by a panic")
		e.terminateAfterMediaLoss(callID, owner)
	}
}
