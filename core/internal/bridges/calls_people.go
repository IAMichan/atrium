package bridges

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"

	"github.com/IAMichan/atrium/core/internal/calls"
	"github.com/IAMichan/atrium/core/internal/model"
)

// errTooMany is for a group with more people than fit in one call.
var errTooMany = errors.New("There are too many people in this group to call them all. Choose who to call")

// describe finds the names and pictures of people by their IDs, for a list of who is in a call.
func (m *Manager) describe(ctx context.Context, network string, ids []string) (map[string]model.Person, error) {
	nb, err := m.net(network)
	if err != nil {
		return nil, err
	}
	people, err := m.store.People(ctx, network, ids)
	if err != nil {
		return nil, err
	}
	out := make(map[string]model.Person, len(people))
	for i := range people {
		nb.nameGhost(ctx, &people[i])
		out[people[i].ID] = people[i]
	}
	return out, nil
}

// nameGhost fills in the name and picture of somebody whom the store does not know.
func (nb *netBridge) nameGhost(ctx context.Context, p *model.Person) {
	if p.Name == "" {
		if ghost, err := nb.br.GetExistingGhostByID(ctx, networkid.UserID(p.ID)); err == nil && ghost != nil {
			p.Name, p.Handle = ghost.Name, ghostHandle(ghost)
			p.AvatarURL = model.MediaURL(nb.mx.realPhoto(mediaIDFromURI(ghost.AvatarMXC)))
		}
	}
	if p.Name == "" {
		p.Name = firstNonEmpty(p.Handle, "Unknown")
	}
}

// How long somebody who was asked to join is shown while the network says nothing about them, and how
// long the user stays alone in a call that the others left. Variables, so tests can be fast.
var (
	askedFor   = 60 * time.Second
	aloneAfter = 5 * time.Second
)

// roster keeps who is in a group call and what is known of their microphone and camera, for the list
// of people of the call.
type roster struct {
	// describe finds names. It can take a moment.
	describe func(ids []string) map[string]model.Person

	mu      sync.Mutex
	next    uint32
	known   map[string]*member
	now     []string // who the network says are there, in the order they came
	somehow bool     // somebody else was in the call
}

type member struct {
	person model.CallPerson
	named  bool
	// asked is when the user asked this person to join.
	asked time.Time
	// saw says that it is known whether the camera is on.
	saw bool
	// camera and screen are the two things that can be the picture.
	camera, screen bool
}

func newRoster(describe func(ids []string) map[string]model.Person) *roster {
	return &roster{describe: describe, known: map[string]*member{}}
}

// of gives the member with this ID. r.mu has to be locked.
func (r *roster) of(id string) *member {
	m := r.known[id]
	if m == nil {
		r.next++
		m = &member{person: model.CallPerson{ID: id, Stream: r.next}}
		r.known[id] = m
	}
	return m
}

// ask adds people who are asked to join, before the network says anything about them.
func (r *roster) ask(ids ...string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, id := range ids {
		m := r.of(id)
		m.asked = time.Now()
		if !slices.Contains(r.now, id) {
			m.person.State = calls.PersonRinging
			r.now = append(r.now, id)
		}
	}
}

// refuse takes somebody away again who could not be asked. It gives their name.
func (r *roster) refuse(id string) string {
	r.name([]string{id})
	r.mu.Lock()
	defer r.mu.Unlock()
	m := r.of(id)
	if m.person.State != calls.PersonConnected {
		m.asked = time.Time{}
		r.now = slices.DeleteFunc(r.now, func(x string) bool { return x == id })
	}
	return m.person.Name
}

// set takes who the network says are there: their state by ID, in order. Somebody who was only just
// asked stays, because the news about others can be older.
func (r *roster) set(ids []string, state map[string]string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, id := range r.now {
		if m := r.of(id); state[id] == "" && time.Since(m.asked) < askedFor && m.person.State == calls.PersonRinging {
			ids = append(ids, id)
		}
	}
	kept := slices.DeleteFunc(slices.Clone(r.now), func(id string) bool { return !slices.Contains(ids, id) })
	for _, id := range ids {
		m := r.of(id)
		if s := state[id]; s != "" {
			m.person.State = s
		}
		if m.person.State == calls.PersonConnected {
			m.asked, r.somehow = time.Time{}, true
		}
		if !slices.Contains(kept, id) {
			kept = append(kept, id)
		}
	}
	for id, m := range r.known {
		if !slices.Contains(kept, id) { // who comes back starts anew
			m.person.Muted, m.person.Video, m.person.Hand, m.saw, m.camera, m.screen = false, false, false, false, false, false
		}
	}
	r.now = kept
}

// change changes what is known of one person.
func (r *roster) change(id string, fn func(*member)) {
	r.mu.Lock()
	defer r.mu.Unlock()
	fn(r.of(id))
}

// stream is the number of the pictures of somebody. first says that nobody told yet that they have one.
func (r *roster) stream(id string) (number uint32, first bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	m := r.of(id)
	return m.person.Stream, !m.saw
}

// name looks up the names of people who have none yet.
func (r *roster) name(ids []string) {
	r.mu.Lock()
	var need []string
	for _, id := range ids {
		if !r.of(id).named {
			need = append(need, id)
		}
	}
	r.mu.Unlock()
	if len(need) == 0 || r.describe == nil {
		return
	}
	found := r.describe(need)
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, id := range need {
		m := r.of(id)
		m.person.Name, m.person.AvatarURL, m.named = found[id].Name, found[id].AvatarURL, found[id].Name != ""
	}
}

// people is the list for the app. Everybody who was there and is not any more is left out.
func (r *roster) people() []model.CallPerson {
	r.mu.Lock()
	now := slices.Clone(r.now)
	r.mu.Unlock()
	r.name(now)
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]model.CallPerson, 0, len(r.now))
	for _, id := range r.now {
		m := r.of(id)
		m.person.Video = m.camera || m.screen
		out = append(out, m.person)
	}
	return out
}

// left says that others were in the call and that nobody is, or is on the way, any more.
func (r *roster) left() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.somehow && len(r.now) == 0
}

// connected says whether somebody else is in the call right now.
func (r *roster) connected() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.ContainsFunc(r.now, func(id string) bool { return r.of(id).person.State == calls.PersonConnected })
}

// state is that of one person, "" when they are not there.
func (r *roster) state(id string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !slices.Contains(r.now, id) {
		return ""
	}
	return r.of(id).person.State
}

// notAdded tells the app that somebody could not be asked to join.
func notAdded(c *calls.Call, name string) {
	c.PushSignal(map[string]string{"type": "not_added", "name": name})
}
