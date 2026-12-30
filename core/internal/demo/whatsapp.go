package demo

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

// PinMessage pins right away: there are no others who have to get it.
func (s *Sim) PinMessage(ctx context.Context, ch *model.Chat, msg *model.Message, stay time.Duration) error {
	now := time.Now()
	if stay <= 0 {
		if err := s.store.Unpin(ctx, msg.ID, now.UnixMilli()); err != nil {
			return err
		}
		return s.notice(ctx, ch, "Unpinned a message")
	}
	if err := s.store.SetPin(ctx, msg.ID, now.UnixMilli(), now.Add(stay).UnixMilli(), true); err != nil {
		return err
	}
	return s.notice(ctx, ch, "Pinned a message")
}

func (s *Sim) SendEvent(ctx context.Context, ch *model.Chat, e model.ChatEvent) error {
	n := store.NewMessage{}
	n.SetEvent(e)
	_, err := s.send(ctx, ch, model.Outgoing{}, n)
	return err
}

func (s *Sim) SetMemberTag(ctx context.Context, ch *model.Chat, tag string) error {
	members, err := s.Members(ctx, ch)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(members, func(p model.Person) bool { return p.IsMe })
	if i < 0 {
		return errors.New("you are not in this group")
	}
	_, err = s.store.SetMemberTag(ctx, ch.ID, members[i].ID, tag, time.Now().UnixMilli())
	return err
}

func (s *Sim) Permissions(_ context.Context, ch *model.Chat) (*model.GroupPermissions, error) {
	if found, ok := s.permissions.Load(ch.ID); ok {
		p := found.(model.GroupPermissions)
		return &p, nil
	}
	return &model.GroupPermissions{AdminsEdit: true}, nil
}

func (s *Sim) SetPermissions(ctx context.Context, ch *model.Chat, p model.GroupPermissionsPatch) error {
	now, err := s.Permissions(ctx, ch)
	if err != nil {
		return err
	}
	set(&now.AdminsEdit, p.AdminsEdit)
	set(&now.AdminsSend, p.AdminsSend)
	set(&now.AdminsAdd, p.AdminsAdd)
	set(&now.Approve, p.Approve)
	s.permissions.Store(ch.ID, *now)
	return nil
}

func set[T any](to, from *T) {
	if from != nil {
		*to = *from
	}
}

// GroupsWith goes by the network: in the demo everybody of a network is in its groups.
func (s *Sim) GroupsWith(ctx context.Context, who []model.Identity) ([]*model.Chat, error) {
	out := []*model.Chat{}
	list, _, err := s.store.ListChats(ctx, store.ChatFilter{Filter: "all", Unlocked: true, Limit: 200})
	if err != nil {
		return nil, err
	}
	for _, ch := range list {
		if ch.Kind == "group" && slices.ContainsFunc(s.members(ch), func(p person) bool {
			return slices.ContainsFunc(who, func(i model.Identity) bool { return i.Network == ch.Network && i.RemoteID == p.id })
		}) {
			out = append(out, ch)
		}
	}
	return out, nil
}
