package api

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/secret"
	"github.com/IAMichan/atrium/core/internal/store"
)

// Secrets are messages that only Atrium can read, see the secret package. AI agents have none of these
// routes, and see "Secret message" where the person sees a card.

const (
	maxSecretLine = 200
	// maxSecretPeople is how many people of a group the app gets. Those who can get secrets come first.
	maxSecretPeople = 200

	sealedLine = "Secret message. Only Atrium can open it."
	askLine    = "I want to share a secret with you. Open this chat in Atrium to allow it."
)

func (s *Server) secretRoutes(all func(string, handlerFunc)) {
	route := func(pattern string, fn handlerFunc) {
		all(pattern, func(w http.ResponseWriter, r *http.Request) (any, error) {
			if s.Secrets == nil {
				return nil, store.ErrNotFound
			}
			return fn(w, r)
		})
	}
	route("GET /v1/chats/{id}/secrets", s.chatSecrets)
	route("POST /v1/chats/{id}/secrets", s.sendSecret)
	route("POST /v1/chats/{id}/secrets/key", s.sendSecretKey)
	route("POST /v1/chats/{id}/secrets/waiting", s.waitSecret)
	route("POST /v1/messages/{id}/secret/waiting", s.retryWaitingSecrets)
	route("DELETE /v1/messages/{id}/secret/waiting", s.cancelWaitingSecrets)
	route("PUT /v1/chats/{id}/secrets/people/{person}", s.trustSecretKey)
	route("POST /v1/messages/{id}/secret", s.openSecret)
}

// secretKeys gives the keys of the person, first the one that the people in this chat know.
func (s *Server) secretKeys(ctx context.Context, chat *model.Chat) (keys []secret.Key, shared bool, err error) {
	ring, err := s.Secrets.Ready(ctx)
	if err != nil {
		return nil, false, err
	}
	for _, o := range ring {
		keys = append(keys, o.Key)
	}
	used, shared, err := s.Store.OwnSecretKeys(ctx, chat.ID)
	if err != nil {
		return nil, false, err
	}
	for _, p := range used {
		if i := slices.IndexFunc(keys, func(k secret.Key) bool { return k.Public() == p }); i >= 0 {
			first := keys[i]
			return slices.Insert(slices.Delete(keys, i, i+1), 0, first), shared, nil
		}
	}
	return keys, false, nil // the others only have a key that is not here
}

// secretBook has what is known about the keys of the people on one network.
type secretBook struct {
	s       *Server
	network string
	known   []store.SecretKey // what the user has for them
	cards   []store.SecretKey // what they sent last
}

func (s *Server) secretBook(ctx context.Context, network string) (*secretBook, error) {
	known, err := s.Store.SecretKeys(ctx, network)
	if err != nil {
		return nil, err
	}
	cards, err := s.Store.SecretCards(ctx, network)
	return &secretBook{s, network, known, cards}, err
}

// find gives the key of a person, and the newer one that they sent after it. The first key of
// somebody counts at once, as in other apps: the network says who sent it.
func (b *secretBook) find(ctx context.Context, person string) (have, changed *store.SecretKey, err error) {
	if len(b.known)+len(b.cards) == 0 {
		return nil, nil, nil
	}
	ids, err := b.s.Store.SamePerson(ctx, b.network, person)
	if err != nil {
		return nil, nil, err
	}
	ids = append(ids, person)
	first := func(list []store.SecretKey) *store.SecretKey {
		if i := slices.IndexFunc(list, func(k store.SecretKey) bool { return slices.Contains(ids, k.Person) }); i >= 0 {
			return &list[i]
		}
		return nil
	}
	have, card := first(b.known), first(b.cards)
	switch {
	case card == nil:
	case have == nil:
		have = &store.SecretKey{Person: person, Key: card.Key, At: card.At}
		err = b.s.Store.SetSecretKey(ctx, b.network, *have)
	case card.At > have.At && card.Key != have.Key:
		changed = card
	}
	return have, changed, err
}

func (s *Server) secretPeople(ctx context.Context, chat *model.Chat, me secret.Public) ([]model.SecretPerson, error) {
	var people []model.Person
	if chat.Kind == "dm" && chat.OtherRemoteID != "" {
		people = []model.Person{{ID: chat.OtherRemoteID, Name: chat.Title, AvatarURL: chat.AvatarURL}}
	} else {
		all, err := s.Backend.Members(ctx, chat)
		if err != nil {
			return nil, err
		}
		people = slices.DeleteFunc(all, func(p model.Person) bool { return p.IsMe })
	}
	book, err := s.secretBook(ctx, chat.Network)
	if err != nil {
		return nil, err
	}
	out := make([]model.SecretPerson, 0, len(people))
	for _, p := range people {
		one := model.SecretPerson{ID: p.ID, Name: p.Name, AvatarURL: p.AvatarURL, State: model.SecretNone}
		have, changed, err := book.find(ctx, p.ID)
		if err != nil {
			return nil, err
		}
		if have != nil {
			one.State, one.Key, one.Verified = model.SecretReady, have.Key, have.Verified
		}
		if changed != nil {
			one.State, one.Key, one.Verified = model.SecretChanged, changed.Key, false
		}
		if key, ok := secret.ParsePublic(one.Key); ok {
			one.Code = secret.Code(me, key)
		}
		out = append(out, one)
	}
	rank := map[string]int{model.SecretChanged: 0, model.SecretReady: 1, model.SecretNone: 2}
	slices.SortStableFunc(out, func(a, b model.SecretPerson) int { return rank[a.State] - rank[b.State] })
	return out[:min(len(out), maxSecretPeople)], nil
}

func (s *Server) chatSecrets(_ http.ResponseWriter, r *http.Request) (any, error) {
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	keys, shared, err := s.secretKeys(r.Context(), chat)
	if err != nil {
		return nil, err
	}
	people, err := s.secretPeople(r.Context(), chat, keys[0].Public())
	if err != nil {
		return nil, err
	}
	ready := 1 // the user can read it too
	for _, p := range people {
		if p.State == model.SecretReady {
			ready++
		}
	}
	if secretCanWait(chat) {
		ready = 2 // also for who has no key yet
	}
	room := secret.Room(textLimit(chat, maxSecretLine+1), min(ready, secret.MaxPeople))
	return model.ChatSecrets{People: people, Shared: shared, Room: room, CanWait: secretCanWait(chat)}, nil
}

// textLimit is how many characters a message can have besides so many others, 0 for no limit.
func textLimit(chat *model.Chat, others int) int {
	if chat.Capabilities.MaxTextLength <= 0 {
		return 0
	}
	return max(chat.Capabilities.MaxTextLength-others, 1)
}

// secretLine is the line for people above what only Atrium can read, in the language of the user.
func secretLine(line, otherwise string) (string, error) {
	line = strings.TrimSpace(line)
	if line == "" {
		return otherwise, nil
	}
	if strings.ContainsAny(line, "\r\n") || utf8.RuneCountInString(line) > maxSecretLine {
		return "", badRequest("That line is too long")
	}
	return line, nil
}

func (s *Server) sendSecret(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		outgoing
		Text string `json:"text"`
		Line string `json:"line"`
		// People is who may read it, with the keys that the user saw. A key that changed in between
		// is not used.
		People []struct {
			ID  string `json:"id"`
			Key string `json:"key"`
		} `json:"people"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Text) == "" {
		return nil, badRequest("The message is empty")
	}
	if len(in.Text) > secret.MaxText {
		return nil, badRequest("This is too long for a secret")
	}
	keys, _, err := s.secretKeys(r.Context(), chat)
	if err != nil {
		return nil, err
	}
	people, err := s.secretPeople(r.Context(), chat, keys[0].Public())
	if err != nil {
		return nil, err
	}
	if len(in.People) == 0 || len(in.People) >= secret.MaxPeople {
		return nil, badRequest("Choose who may read it")
	}
	to := []secret.Public{keys[0].Public()}
	for _, p := range in.People {
		key, ok := secret.ParsePublic(p.Key)
		if !ok || !slices.ContainsFunc(people, func(o model.SecretPerson) bool {
			return o.ID == p.ID && o.Key == p.Key && o.State == model.SecretReady
		}) {
			return nil, &apiError{http.StatusConflict, "key_changed", "The key of somebody in this chat changed. Look at it and send it again."}
		}
		to = append(to, key)
	}
	line, err := secretLine(in.Line, sealedLine)
	if err != nil {
		return nil, err
	}
	sealed, err := secret.Seal(keys[0], to, in.Text)
	if err != nil {
		return nil, err
	}
	return s.sendSealed(r, chat, in.outgoing, line+"\n"+sealed)
}

func (s *Server) sendSealed(r *http.Request, chat *model.Chat, in outgoing, text string) (*model.Message, error) {
	in.Agent, in.LinkCard, in.Mentions = false, false, nil
	out, err := s.check(r, chat, in, text)
	if err != nil {
		return nil, err
	}
	if err = checkText(chat, text); err != nil {
		return nil, err
	}
	return s.Backend.SendText(r.Context(), chat, out)
}

// sendSecretKey gives the others in a chat the public key of the user, and with ask asks for theirs.
func (s *Server) sendSecretKey(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		outgoing
		Ask  bool   `json:"ask"`
		Line string `json:"line"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	keys, _, err := s.secretKeys(r.Context(), chat)
	if err != nil {
		return nil, err
	}
	otherwise := "You can send me secrets with Atrium now."
	if in.Ask {
		otherwise = askLine
	}
	line, err := secretLine(in.Line, otherwise)
	if err != nil {
		return nil, err
	}
	return s.sendSealed(r, chat, in.outgoing, line+"\n"+secret.Card(keys[0].Public(), in.Ask))
}

// trustSecretKey is the person saying that a new key is right, or that they compared the code.
func (s *Server) trustSecretKey(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Key      string `json:"key"`
		Verified bool   `json:"verified"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	person := r.PathValue("person")
	book, err := s.secretBook(r.Context(), chat.Network)
	if err != nil {
		return nil, err
	}
	have, changed, err := book.find(r.Context(), person)
	if err != nil {
		return nil, err
	}
	now := have
	if changed != nil {
		now = changed
	}
	if now == nil {
		return nil, store.ErrNotFound
	}
	if now.Key != in.Key {
		return nil, &apiError{http.StatusConflict, "key_changed", "The key of this person changed again. Look at it once more."}
	}
	next := store.SecretKey{Person: person, Key: now.Key, At: now.At, Verified: in.Verified}
	// An answer under the other id of the same person would hide this one.
	ids, err := s.Store.SamePerson(r.Context(), chat.Network, person)
	if err != nil {
		return nil, err
	}
	for _, k := range book.known {
		if slices.Contains(ids, k.Person) {
			other := next
			other.Person = k.Person
			if err = s.Store.SetSecretKey(r.Context(), chat.Network, other); err != nil {
				return nil, err
			}
		}
	}
	if err = s.Store.SetSecretKey(r.Context(), chat.Network, next); err != nil {
		return nil, err
	}
	return s.chatSecrets(w, r)
}

func (s *Server) openSecret(_ http.ResponseWriter, r *http.Request) (any, error) {
	msg, chat, err := s.messageAndChat(r)
	if err != nil {
		return nil, err
	}
	if msg.Deleted || msg.Secret == nil || msg.Secret.Kind != secret.KindSecret {
		return nil, badRequest("This is not a secret")
	}
	wire, ok := secret.Read(msg.Secret.Raw)
	if !ok {
		return nil, badRequest("This is not a secret")
	}
	ring, err := s.Secrets.Keys(r.Context())
	if err != nil {
		return nil, err
	}
	keys := make([]secret.Key, len(ring))
	for i, o := range ring {
		keys[i] = o.Key
	}
	text, from, err := secret.Open(keys, wire)
	switch {
	case errors.Is(err, secret.ErrNotForYou):
		return nil, &apiError{http.StatusConflict, "not_for_you", "This secret was not made for this Atrium"}
	case errors.Is(err, secret.ErrNewer):
		return nil, &apiError{http.StatusConflict, "newer", "A newer Atrium made this secret. Update Atrium to read it."}
	case err != nil:
		return nil, &apiError{http.StatusConflict, "damaged", "This secret is damaged. Ask for it again."}
	}
	out := model.OpenedSecret{Text: text, From: "other"}
	if msg.Sender.IsMe {
		if slices.ContainsFunc(keys, func(k secret.Key) bool { return k.Public() == from }) {
			out.From = "you"
		}
		return out, nil
	}
	if msg.Sender.ID == "" {
		return out, nil
	}
	book, err := s.secretBook(r.Context(), chat.Network)
	if err != nil {
		return nil, err
	}
	have, _, err := book.find(r.Context(), msg.Sender.ID)
	switch {
	case err != nil:
		return nil, err
	case have != nil && have.Key == from.String():
		out.From = "known"
	case have == nil && !slices.ContainsFunc(keys, func(k secret.Key) bool { return k.Public() == from }):
		out.From = "new"
		err = s.Store.SetSecretKey(r.Context(), chat.Network, store.SecretKey{Person: msg.Sender.ID, Key: from.String(), At: min(msg.Timestamp, time.Now().UnixMilli())})
	}
	return out, err
}
