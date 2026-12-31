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

func (s *Sim) Privacy(_ context.Context, accountID string) (*model.PrivacySettings, error) {
	on := network(accountID)
	if on != "whatsapp" && on != "telegram" {
		return nil, errors.New("this network has no privacy settings that Atrium can change")
	}
	if found, ok := s.privacy.Load(accountID); ok {
		p := found.(model.PrivacySettings)
		return &p, nil
	}
	if on == "telegram" {
		return &model.PrivacySettings{
			LastSeen: model.SeenByAll, Photo: model.SeenByAll, About: model.SeenByAll, Phone: model.SeenByContacts,
			Forwards: model.SeenByAll, Groups: model.SeenByAll, Calls: model.SeenByAll, Timer: new(int64),
		}, nil
	}
	receipts := true
	return &model.PrivacySettings{
		LastSeen: model.SeenByContacts, Online: model.SeenByAll, Photo: model.SeenByAll, About: model.SeenByMost,
		Groups: model.SeenByContacts, Calls: model.SeenByAll, ReadReceipts: &receipts,
	}, nil
}

func (s *Sim) SetPrivacy(ctx context.Context, accountID string, p model.PrivacyPatch) error {
	now, err := s.Privacy(ctx, accountID)
	if err != nil {
		return err
	}
	set(&now.LastSeen, p.LastSeen)
	set(&now.Online, p.Online)
	set(&now.Photo, p.Photo)
	set(&now.About, p.About)
	set(&now.Groups, p.Groups)
	set(&now.Calls, p.Calls)
	set(&now.Phone, p.Phone)
	set(&now.Forwards, p.Forwards)
	if p.ReadReceipts != nil {
		now.ReadReceipts = p.ReadReceipts
	}
	if p.Timer != nil {
		now.Timer = p.Timer
	}
	s.privacy.Store(accountID, *now)
	return nil
}
