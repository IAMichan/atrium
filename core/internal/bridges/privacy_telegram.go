package bridges

import (
	"context"
	"errors"

	"go.mau.fi/mautrix-telegram/pkg/gotd/tg"
	"golang.org/x/sync/errgroup"

	"github.com/IAMichan/atrium/core/internal/model"
)

// tgPrivacyAPI is what the privacy settings need of Telegram.
type tgPrivacyAPI interface {
	AccountGetPrivacy(ctx context.Context, key tg.InputPrivacyKeyClass) (*tg.AccountPrivacyRules, error)
	AccountSetPrivacy(ctx context.Context, r *tg.AccountSetPrivacyRequest) (*tg.AccountPrivacyRules, error)
	MessagesGetDefaultHistoryTTL(ctx context.Context) (*tg.DefaultHistoryTTL, error)
	MessagesSetDefaultHistoryTTL(ctx context.Context, period int) (bool, error)
}

type tgPrivacy struct{ api tgPrivacyAPI }

func (t tgPrivacy) read(ctx context.Context) (*model.PrivacySettings, error) {
	var out model.PrivacySettings
	all, ctx := errgroup.WithContext(ctx)
	for _, s := range []struct {
		key tg.InputPrivacyKeyClass
		to  *string
	}{
		{&tg.InputPrivacyKeyStatusTimestamp{}, &out.LastSeen},
		{&tg.InputPrivacyKeyProfilePhoto{}, &out.Photo},
		{&tg.InputPrivacyKeyAbout{}, &out.About},
		{&tg.InputPrivacyKeyPhoneNumber{}, &out.Phone},
		{&tg.InputPrivacyKeyForwards{}, &out.Forwards},
		{&tg.InputPrivacyKeyChatInvite{}, &out.Groups},
		{&tg.InputPrivacyKeyPhoneCall{}, &out.Calls},
	} {
		all.Go(func() error {
			found, err := t.api.AccountGetPrivacy(ctx, s.key)
			if err != nil {
				return err
			}
			*s.to = tgSeenBy(found.Rules)
			return nil
		})
	}
	all.Go(func() error {
		found, err := t.api.MessagesGetDefaultHistoryTTL(ctx)
		if err != nil {
			return err
		}
		seconds := int64(found.Period)
		out.Timer = &seconds
		return nil
	})
	if err := all.Wait(); err != nil {
		return nil, err
	}
	return &out, nil
}

func (t tgPrivacy) change(ctx context.Context, p model.PrivacyPatch) error {
	if p.Online != nil || p.ReadReceipts != nil {
		return errors.New("Telegram does not have this setting") //nolint:staticcheck // a name starts it
	}
	for _, s := range []struct {
		key tg.InputPrivacyKeyClass
		to  *string
	}{
		{&tg.InputPrivacyKeyStatusTimestamp{}, p.LastSeen},
		{&tg.InputPrivacyKeyProfilePhoto{}, p.Photo},
		{&tg.InputPrivacyKeyAbout{}, p.About},
		{&tg.InputPrivacyKeyPhoneNumber{}, p.Phone},
		{&tg.InputPrivacyKeyForwards{}, p.Forwards},
		{&tg.InputPrivacyKeyChatInvite{}, p.Groups},
		{&tg.InputPrivacyKeyPhoneCall{}, p.Calls},
	} {
		if s.to == nil {
			continue
		}
		// A change replaces all rules, so the exceptions that are there now go along.
		now, err := t.api.AccountGetPrivacy(ctx, s.key)
		if err != nil {
			return err
		}
		rules, err := tgRules(now, *s.to)
		if err != nil {
			return err
		}
		if _, err = t.api.AccountSetPrivacy(ctx, &tg.AccountSetPrivacyRequest{Key: s.key, Rules: rules}); err != nil {
			return err
		}
	}
	if p.Timer != nil {
		_, err := t.api.MessagesSetDefaultHistoryTTL(ctx, int(*p.Timer))
		return err
	}
	return nil
}

// tgSeenBy gives our name for who may see something, without the exceptions.
func tgSeenBy(rules []tg.PrivacyRuleClass) string {
	for _, r := range rules {
		switch r.(type) {
		case *tg.PrivacyValueAllowAll:
			return model.SeenByAll
		case *tg.PrivacyValueAllowContacts:
			return model.SeenByContacts
		case *tg.PrivacyValueAllowCloseFriends:
			return model.SeenByMost
		case *tg.PrivacyValueDisallowAll:
			return model.SeenByNobody
		}
	}
	return model.SeenByNobody // what Telegram does when no rule fits
}

// tgRules makes the rules for a choice and keeps the exceptions of now. As in Telegram's own apps,
// somebody who may always see it is no exception to everyone, and somebody who never may is none to
// nobody. It gives an error when an exception would get lost, as that person could then see it.
func tgRules(now *tg.AccountPrivacyRules, to string) ([]tg.InputPrivacyRuleClass, error) {
	var base tg.InputPrivacyRuleClass
	switch to {
	case model.SeenByAll:
		base = &tg.InputPrivacyValueAllowAll{}
	case model.SeenByContacts:
		base = &tg.InputPrivacyValueAllowContacts{}
	case model.SeenByNobody:
		base = &tg.InputPrivacyValueDisallowAll{}
	default:
		return nil, errors.New("Telegram does not have this choice") //nolint:staticcheck // a name starts it
	}
	people := map[int64]tg.InputUserClass{}
	for _, u := range now.Users {
		user, ok := u.(*tg.User)
		if !ok || user.Min { // the access hash of a short user does not work here
			continue
		}
		if hash, ok := user.GetAccessHash(); ok {
			people[user.ID] = &tg.InputUser{UserID: user.ID, AccessHash: hash}
		}
	}
	lost := false
	input := func(list []int64) []tg.InputUserClass {
		out := make([]tg.InputUserClass, 0, len(list))
		for _, id := range list {
			who, ok := people[id]
			if !ok {
				lost = true
				continue
			}
			out = append(out, who)
		}
		return out
	}
	var always, never []tg.InputPrivacyRuleClass
	for _, r := range now.Rules {
		switch r := r.(type) {
		case *tg.PrivacyValueAllowUsers:
			if to != model.SeenByAll {
				always = append(always, &tg.InputPrivacyValueAllowUsers{Users: input(r.Users)})
			}
		case *tg.PrivacyValueAllowChatParticipants:
			always = append(always, &tg.InputPrivacyValueAllowChatParticipants{Chats: r.Chats})
		case *tg.PrivacyValueAllowPremium:
			always = append(always, &tg.InputPrivacyValueAllowPremium{})
		case *tg.PrivacyValueAllowBots:
			always = append(always, &tg.InputPrivacyValueAllowBots{})
		case *tg.PrivacyValueDisallowUsers:
			if to != model.SeenByNobody {
				never = append(never, &tg.InputPrivacyValueDisallowUsers{Users: input(r.Users)})
			}
		case *tg.PrivacyValueDisallowChatParticipants:
			never = append(never, &tg.InputPrivacyValueDisallowChatParticipants{Chats: r.Chats})
		case *tg.PrivacyValueDisallowBots:
			never = append(never, &tg.InputPrivacyValueDisallowBots{})
		}
	}
	if lost {
		return nil, errors.New("you made exceptions that Atrium cannot keep, so change this in Telegram itself")
	}
	var rules []tg.InputPrivacyRuleClass
	if to != model.SeenByAll {
		rules = append(rules, always...)
	}
	if to != model.SeenByNobody {
		rules = append(rules, never...)
	}
	return append(rules, base), nil
}
