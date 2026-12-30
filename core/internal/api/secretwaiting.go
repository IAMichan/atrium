package api

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
	"github.com/IAMichan/atrium/core/internal/store"
	"github.com/IAMichan/atrium/core/internal/vault"
)

// A secret can be written before the other person gave their key. It waits here, sealed with the key
// in the keychain, and goes once the key is there. The first key of somebody counts at once, as it
// does when the person writes a secret after it came (see secretBook.find).

// waitingPace is how often to look without news, such as when the keychain was locked.
const waitingPace = time.Minute

// waitingSecrets is held while one goes, so that it cannot be cancelled halfway.
type waitingSecrets struct{ mu sync.Mutex }

// waitingText is what is sealed of a secret that waits.
type waitingText struct {
	Text       string `json:"text"`
	Line       string `json:"line"`
	ReplyTo    string `json:"reply_to,omitempty"`
	ThreadRoot string `json:"thread_root,omitempty"`
}

func waitingLabel(id string) string { return "secrets:waiting|" + id }

func secretCanWait(chat *model.Chat) bool { return chat.Kind == "dm" && chat.OtherRemoteID != "" }

// waitSecret keeps a secret for somebody without a key, and asks them for it. With ask false it
// waits for the answer to the question that is in the chat already.
func (s *Server) waitSecret(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		outgoing
		Text    string `json:"text"`
		Line    string `json:"line"`
		Ask     bool   `json:"ask"`
		AskLine string `json:"ask_line"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	ctx := r.Context()
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	if !secretCanWait(chat) {
		return nil, badRequest("In a group, wait until they allowed it")
	}
	if strings.TrimSpace(in.Text) == "" {
		return nil, badRequest("The message is empty")
	}
	if len(in.Text) > secret.Room(textLimit(chat, maxSecretLine+1), 2) {
		return nil, badRequest("This is too long for a secret")
	}
	line, err := secretLine(in.Line, sealedLine)
	if err != nil {
		return nil, err
	}
	ask, err := secretLine(in.AskLine, askLine)
	if err != nil {
		return nil, err
	}
	if _, err = s.check(r, chat, in.outgoing, line); err != nil {
		return nil, err
	}
	keys, _, err := s.secretKeys(ctx, chat)
	if err != nil {
		return nil, err
	}
	people, err := s.secretPeople(ctx, chat, keys[0].Public())
	if err != nil {
		return nil, err
	}
	if people[0].State != model.SecretNone {
		return nil, &apiError{http.StatusConflict, "key_changed", "The key of somebody in this chat changed. Look at it and send it again."}
	}
	// Sealed first: without a key for that nobody has to be asked.
	one := store.WaitingSecret{ID: rand.Text()}
	plain, err := json.Marshal(waitingText{in.Text, line, in.ReplyTo, in.ThreadRoot})
	if err != nil {
		return nil, err
	}
	if one.Sealed, err = s.Secrets.Vault.Seal(plain, waitingLabel(one.ID)); err != nil {
		return nil, err
	}
	if !in.Ask {
		if one.MessageID, err = s.Store.LastSecretAsk(ctx, chat.ID); err != nil {
			return nil, err
		}
	}
	if one.MessageID == "" {
		sent, err := s.sendSealed(r, chat, outgoing{ClientTxnID: in.ClientTxnID}, ask+"\n"+secret.Card(keys[0].Public(), true))
		if err != nil {
			return nil, err
		}
		one.MessageID = sent.ID
	}
	// The question is out, so this goes on when the app is gone.
	return s.Store.AddWaitingSecret(context.WithoutCancel(ctx), one)
}

// secretAsk gives the question of a request about what waits for it.
func (s *Server) secretAsk(r *http.Request) (*model.Message, error) {
	msg, _, err := s.messageAndChat(r)
	if err != nil {
		return nil, err
	}
	if msg.Deleted || !msg.Sender.IsMe || msg.Secret == nil || msg.Secret.Kind != secret.KindAsk {
		return nil, badRequest("No secret waits for this")
	}
	return msg, nil
}

func (s *Server) retryWaitingSecrets(_ http.ResponseWriter, r *http.Request) (any, error) {
	msg, err := s.secretAsk(r)
	if err != nil {
		return nil, err
	}
	if err = s.Store.RetryWaitingSecrets(r.Context(), msg.ID); err != nil {
		return nil, err
	}
	return s.Store.GetMessage(r.Context(), msg.ID)
}

func (s *Server) cancelWaitingSecrets(_ http.ResponseWriter, r *http.Request) (any, error) {
	s.waiting.mu.Lock()
	defer s.waiting.mu.Unlock()
	msg, err := s.secretAsk(r)
	if err != nil {
		return nil, err
	}
	if msg.Secret.Waiting == 0 {
		return nil, &apiError{http.StatusConflict, "sent", "The secret was sent already"}
	}
	if err = s.Store.CancelWaitingSecrets(r.Context(), msg.ID); err != nil {
		return nil, err
	}
	return s.Store.GetMessage(r.Context(), msg.ID)
}

// SendWaitingSecrets sends secrets when the key for them came, until ctx ends.
func (s *Server) SendWaitingSecrets(ctx context.Context) {
	if s.Secrets == nil {
		return
	}
	pace := time.NewTicker(waitingPace)
	defer pace.Stop()
	for {
		list, err := s.Store.WaitingSecrets(ctx)
		stuck := map[string]bool{} // of these questions the next ones wait too, so that they go in order
		for _, one := range list {
			if stuck[one.MessageID] {
				continue
			}
			sent, serr := s.sendWaiting(ctx, one)
			stuck[one.MessageID] = !sent
			err = errors.Join(err, serr)
		}
		if err != nil && ctx.Err() == nil {
			s.Log.Warn().Err(err).Msg("A secret that waits could not be looked at")
		}
		select {
		case <-ctx.Done():
			return
		case <-s.Store.SecretNews():
		case <-pace.C:
		}
	}
}

// sendWaiting sends one secret when there is a key for it. An error is for what may be over the next
// time; the person hears of the rest at the question.
func (s *Server) sendWaiting(ctx context.Context, one store.WaitingSecret) (sent bool, err error) {
	s.waiting.mu.Lock()
	defer s.waiting.mu.Unlock()
	if waits, err := s.Store.IsSecretWaiting(ctx, one.ID); err != nil || !waits {
		return !waits, err
	}
	chat, err := s.Store.GetChat(ctx, one.ChatID)
	if err != nil {
		return false, err
	}
	keys, _, err := s.secretKeys(ctx, chat)
	if err != nil {
		return false, err
	}
	people, err := s.secretPeople(ctx, chat, keys[0].Public())
	if err != nil || len(people) != 1 || people[0].State == model.SecretNone {
		return false, err
	}
	fail := func(problem string) (bool, error) { return false, s.Store.FailWaitingSecret(ctx, one, problem) }
	if people[0].State == model.SecretChanged {
		return fail("There is a new key. Choose Secret in this chat to look at it first.")
	}
	to, ok := secret.ParsePublic(people[0].Key)
	if !ok {
		return false, errors.New("a key that is stored is damaged")
	}
	if chat.ReadOnly {
		return fail("You cannot write in this chat")
	}
	plain, err := s.Secrets.Vault.Open(one.Sealed, waitingLabel(one.ID))
	if errors.Is(err, vault.ErrOpen) {
		return fail("This computer can no longer open the secret. Cancel it and write it again.")
	}
	if err != nil {
		return false, err // a locked keychain
	}
	var w waitingText
	if err = json.Unmarshal(plain, &w); err != nil {
		return false, err
	}
	sealed, err := secret.Seal(keys[0], []secret.Public{keys[0].Public(), to}, w.Text)
	if err != nil {
		return false, err
	}
	text := w.Line + "\n" + sealed
	if err = checkText(chat, text); err == nil {
		// With this ID the network gets it once, also when Atrium stops before it is off the list.
		_, err = s.Backend.SendText(ctx, chat, model.Outgoing{Text: text, ReplyTo: w.ReplyTo, ThreadRoot: w.ThreadRoot, TxnID: one.ID})
	}
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if err != nil {
		return fail(err.Error())
	}
	return true, s.Store.RemoveWaitingSecret(ctx, one)
}
