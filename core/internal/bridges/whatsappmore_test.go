package bridges

import (
	"reflect"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/event"

	"github.com/IAMichan/atrium/core/internal/model"
	"github.com/IAMichan/atrium/core/internal/store"
)

func TestEventsOfWhatsApp(t *testing.T) {
	const times = `<p>Start time: <time datetime="2027-03-01T19:00:00+01:00">Mon, 01 Mar 2027 19:00:00 CET</time>`
	start := time.Date(2027, 3, 1, 18, 0, 0, 0, time.UTC).UnixMilli()
	for html, want := range map[string]*model.ChatEvent{
		`<h4>Dinner</h4>` + times + `</p>`: {Name: "Dinner", Start: start},
		`<h4>Tom &amp; Jo<span> (Canceled)</span></h4>` + times + `<br>End time: <time datetime="2027-03-01T21:00:00+01:00">x</time></p>` +
			`<p>Location: Caf&#233; &lt;1&gt;</p><p>Bring <strong>food</strong><br>and drinks</p><p>Join link: <a href="https://example.com/a?b=1&amp;c=2">x</a></p>`: {
			Name: "Tom & Jo", Canceled: true, Start: start, End: start + 2*3600_000, Place: "Café <1>", Notes: "Bring **food**\nand drinks", Link: "https://example.com/a?b=1&c=2",
		},
		`<h4>x</h4>` + times + `</p><p>Join link: <a href="javascript:alert(1)">x</a></p>`: {Name: "x", Start: start},
		`<h4>A title</h4><p>that somebody wrote</p>`:                                       nil,
		`Dinner`: nil,
	} {
		got := newLocalMX(&Manager{}, "whatsapp").eventOf(&event.MessageEventContent{Format: event.FormatHTML, FormattedBody: html})
		if (got == nil) != (want == nil) || got != nil && *got != *want {
			t.Errorf("%s\ngot  %+v\nwant %+v", html, got, want)
		}
	}
	mc := &event.MessageEventContent{Format: event.FormatHTML, FormattedBody: `<h4>Dinner</h4>` + times + `</p>`}
	if newLocalMX(&Manager{}, "telegram").eventOf(mc) != nil {
		t.Error("another network has no events like this")
	}

	sent, err := waEventOf(model.ChatEvent{Name: "Dinner", Place: "Home", Start: start, End: start + 1000})
	if e := sent.GetEventMessage(); err != nil || e.GetName() != "Dinner" || e.GetLocation().GetName() != "Home" || e.GetStartTime() != start/1000 ||
		e.GetEndTime() != start/1000+1 || e.Description != nil || len(sent.GetMessageContextInfo().GetMessageSecret()) != 32 {
		t.Errorf("%v %+v", err, sent)
	}
}

func TestPinsFromTheNetwork(t *testing.T) {
	m, st, client, _ := startFake(t)
	chat := openChat(t, st, client, "c-1")
	first := lastMessage(t, st, chat.ID, "text")
	mx := newLocalMX(m, "whatsapp")
	at := time.Now().UnixMilli()
	says := func(body string, at int64) int {
		t.Helper()
		if err := mx.pinnedBy(t.Context(), store.NewMessage{ReplyToID: first.ID, Timestamp: at}, &event.MessageEventContent{MsgType: event.MsgNotice, Body: body}); err != nil {
			t.Fatal(err)
		}
		pins, err := st.Pins(t.Context(), chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		return len(pins)
	}
	for _, step := range []struct {
		body string
		at   int64
		want int
	}{
		{"Something else", at, 0}, {"Pinned a message", at, 1}, {"Unpinned a message", at + 1, 0}, {"Pinned a message", at - 30*24*3600_000, 0},
	} {
		if got := says(step.body, step.at); got != step.want {
			t.Errorf("after %q: %d pins, want %d", step.body, got, step.want)
		}
	}
}

func TestTagsInMessages(t *testing.T) {
	label := func(s string) *waE2E.MemberLabel { return &waE2E.MemberLabel{Label: &s} }
	change := func(s string) *waE2E.Message {
		return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_GROUP_MEMBER_LABEL_CHANGE.Enum(), MemberLabel: label(s)}}
	}
	for _, c := range []struct {
		msg *waE2E.Message
		tag string
		ok  bool
	}{
		{change("Coach"), "Coach", true},
		{change(""), "", true},
		{&waE2E.Message{ImageMessage: &waE2E.ImageMessage{ContextInfo: &waE2E.ContextInfo{MemberLabel: label("Coach")}}}, "Coach", true},
		{&waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("hi")}}, "", false},
		{&waE2E.Message{Conversation: proto.String("hi")}, "", false},
		{nil, "", false},
	} {
		if tag, ok := tagIn(c.msg); tag != c.tag || ok != c.ok {
			t.Errorf("%v: %q %v", c.msg, tag, ok)
		}
	}
}

func TestPrivacyOfWhatsApp(t *testing.T) {
	got := privacyFrom(types.PrivacySettings{
		LastSeen: types.PrivacySettingNone, Online: types.PrivacySettingMatchLastSeen, Profile: types.PrivacySettingContactBlacklist,
		Status: types.PrivacySettingContacts, GroupAdd: types.PrivacySettingAll, CallAdd: types.PrivacySettingKnown, ReadReceipts: types.PrivacySettingNone,
	})
	want := model.PrivacySettings{LastSeen: "nobody", Online: "last_seen", Photo: "contacts_except", About: "contacts", Groups: "all", Calls: "contacts", ReadReceipts: new(bool)}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
}
