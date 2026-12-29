package bridges

import (
	"context"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"maunium.net/go/mautrix/bridgev2"

	"github.com/IAMichan/atrium/core/internal/model"
)

// A phone can stay silent about one chat for ever, such as one it no longer has, and the import would
// then never end. A phone that is off is silent too, and that must not cost a chat its older messages.
// So the import only leaves a chat alone when the phone gave a sign of life while it did not answer.

// silentTimes is how many of those times it takes.
const silentTimes = 2

// silentFor is how long each lasts at least. The WhatsApp connector asks about a chat once an hour; what
// is asked in between only waits for the same answer. It is a variable for the tests.
var silentFor = 65 * time.Minute

type chatSilence struct {
	since time.Time
	times int
}

// answeredAbout notes that the phone answered about a chat.
func (h *historyImport) answeredAbout(chatID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.heard = time.Now()
	delete(h.silent, chatID)
}

// silentAbout notes that it did not, and says whether that was often enough to leave the chat alone.
// seen is when the network last saw the phone.
func (h *historyImport) silentAbout(chatID string, now, seen time.Time) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	s, ok := h.silent[chatID]
	if !ok {
		h.silent[chatID] = chatSilence{since: now}
		return false
	}
	if now.Sub(s.since) < silentFor || (!h.heard.After(s.since) && !seen.After(s.since)) {
		return false
	}
	s.since, s.times = now, s.times+1
	h.silent[chatID] = s
	return s.times >= silentTimes
}

// givesUpOn is for a question about a chat that got no answer. When it is true, this run is done with
// the chat. The user can ask the phone again later.
func (m *Manager) givesUpOn(ctx context.Context, h *historyImport, chat *model.Chat) bool {
	var seen time.Time
	if _, ul, err := m.connectedLogin(ctx, chat.AccountID); err == nil {
		seen = phoneSeen(ul)
	}
	if !h.silentAbout(chat.ID, time.Now(), seen) {
		return false
	}
	m.log.Warn().Str("network", chat.Network).Msg("The phone does not answer about a chat; the import goes on without it")
	h.doneWith(chat.ID)
	return true
}

// phoneSeen is when WhatsApp last saw the user's own phone, to the hour.
func phoneSeen(ul *bridgev2.UserLogin) time.Time {
	if meta, ok := ul.Metadata.(*waid.UserLoginMetadata); ok {
		return meta.PhoneLastSeen.Time
	}
	return time.Time{}
}
