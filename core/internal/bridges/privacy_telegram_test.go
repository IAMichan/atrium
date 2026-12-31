package bridges

import (
	"context"
	"reflect"
	"sync"
	"testing"

	"go.mau.fi/mautrix-telegram/pkg/gotd/tg"

	"github.com/IAMichan/atrium/core/internal/model"
)

// fakeTGPrivacy keeps rules as Telegram does, by the type of their key.
type fakeTGPrivacy struct {
	mu    sync.Mutex
	rules map[uint32]*tg.AccountPrivacyRules
	set   []*tg.AccountSetPrivacyRequest
	timer int
}

func (f *fakeTGPrivacy) AccountGetPrivacy(_ context.Context, key tg.InputPrivacyKeyClass) (*tg.AccountPrivacyRules, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r, ok := f.rules[key.TypeID()]; ok {
		return r, nil
	}
	return &tg.AccountPrivacyRules{Rules: []tg.PrivacyRuleClass{&tg.PrivacyValueAllowAll{}}}, nil
}

func (f *fakeTGPrivacy) AccountSetPrivacy(_ context.Context, r *tg.AccountSetPrivacyRequest) (*tg.AccountPrivacyRules, error) {
	f.set = append(f.set, r)
	return &tg.AccountPrivacyRules{}, nil
}

func (f *fakeTGPrivacy) MessagesGetDefaultHistoryTTL(context.Context) (*tg.DefaultHistoryTTL, error) {
	return &tg.DefaultHistoryTTL{Period: f.timer}, nil
}

func (f *fakeTGPrivacy) MessagesSetDefaultHistoryTTL(_ context.Context, period int) (bool, error) {
	f.timer = period
	return true, nil
}

func TestPrivacyOfTelegram(t *testing.T) {
	only := func(r ...tg.PrivacyRuleClass) *tg.AccountPrivacyRules { return &tg.AccountPrivacyRules{Rules: r} }
	api := &fakeTGPrivacy{timer: 86400, rules: map[uint32]*tg.AccountPrivacyRules{
		tg.InputPrivacyKeyStatusTimestampTypeID: only(&tg.PrivacyValueDisallowUsers{Users: []int64{1}}, &tg.PrivacyValueAllowContacts{}, &tg.PrivacyValueDisallowAll{}),
		tg.InputPrivacyKeyPhoneNumberTypeID:     only(&tg.PrivacyValueDisallowAll{}),
		tg.InputPrivacyKeyForwardsTypeID:        only(&tg.PrivacyValueAllowUsers{Users: []int64{1}}),
		tg.InputPrivacyKeyAboutTypeID:           only(&tg.PrivacyValueAllowCloseFriends{}),
	}}
	got, err := tgPrivacy{api}.read(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	day := int64(86400)
	want := &model.PrivacySettings{
		LastSeen: "contacts", Photo: "all", About: "contacts_except", Phone: "nobody", Forwards: "nobody", Groups: "all", Calls: "all", Timer: &day,
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
}

func TestChangePrivacyOfTelegram(t *testing.T) {
	api := &fakeTGPrivacy{}
	nobody, week, on := model.SeenByNobody, int64(7*86400), true
	if err := (tgPrivacy{api}).change(t.Context(), model.PrivacyPatch{Calls: &nobody, Timer: &week}); err != nil {
		t.Fatal(err)
	}
	want := &tg.AccountSetPrivacyRequest{Key: &tg.InputPrivacyKeyPhoneCall{}, Rules: []tg.InputPrivacyRuleClass{&tg.InputPrivacyValueDisallowAll{}}}
	if len(api.set) != 1 || !reflect.DeepEqual(api.set[0], want) || api.timer != 7*86400 {
		t.Errorf("sent %+v, timer %d", api.set, api.timer)
	}
	if (tgPrivacy{api}).change(t.Context(), model.PrivacyPatch{ReadReceipts: &on}) == nil {
		t.Error("Telegram has no read receipts to turn off")
	}
}

func TestExceptionsOnTelegramStay(t *testing.T) {
	user := func(id, hash int64) *tg.User {
		u := &tg.User{ID: id}
		u.SetAccessHash(hash)
		return u
	}
	now := &tg.AccountPrivacyRules{
		Rules: []tg.PrivacyRuleClass{
			&tg.PrivacyValueAllowUsers{Users: []int64{1}}, &tg.PrivacyValueAllowChatParticipants{Chats: []int64{5}}, &tg.PrivacyValueAllowPremium{},
			&tg.PrivacyValueDisallowUsers{Users: []int64{2}}, &tg.PrivacyValueDisallowChatParticipants{Chats: []int64{6}}, &tg.PrivacyValueAllowContacts{},
		},
		Users: []tg.UserClass{user(1, 11), user(2, 22)},
	}
	always := []tg.InputPrivacyRuleClass{
		&tg.InputPrivacyValueAllowUsers{Users: []tg.InputUserClass{&tg.InputUser{UserID: 1, AccessHash: 11}}},
		&tg.InputPrivacyValueAllowChatParticipants{Chats: []int64{5}}, &tg.InputPrivacyValueAllowPremium{},
	}
	never := []tg.InputPrivacyRuleClass{
		&tg.InputPrivacyValueDisallowUsers{Users: []tg.InputUserClass{&tg.InputUser{UserID: 2, AccessHash: 22}}},
		&tg.InputPrivacyValueDisallowChatParticipants{Chats: []int64{6}},
	}
	join := func(lists ...[]tg.InputPrivacyRuleClass) (out []tg.InputPrivacyRuleClass) {
		for _, l := range lists {
			out = append(out, l...)
		}
		return out
	}
	for to, want := range map[string][]tg.InputPrivacyRuleClass{
		model.SeenByAll:      join(never, []tg.InputPrivacyRuleClass{&tg.InputPrivacyValueAllowAll{}}),
		model.SeenByContacts: join(always, never, []tg.InputPrivacyRuleClass{&tg.InputPrivacyValueAllowContacts{}}),
		model.SeenByNobody:   join(always, []tg.InputPrivacyRuleClass{&tg.InputPrivacyValueDisallowAll{}}),
	} {
		if got, err := tgRules(now, to); err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %v %v", to, got, err)
		}
	}
	if _, err := tgRules(now, model.SeenByMost); err == nil {
		t.Error("only Telegram itself can choose some contacts")
	}
	for _, unknown := range []tg.UserClass{&tg.User{ID: 2}, &tg.UserEmpty{ID: 2}} {
		now.Users[1] = unknown
		if _, err := tgRules(now, model.SeenByAll); err == nil {
			t.Errorf("%T: somebody who may never see it got lost", unknown)
		}
	}
	if _, err := tgRules(now, model.SeenByNobody); err != nil {
		t.Errorf("nobody needs no exceptions for who may never see it: %v", err)
	}
}
