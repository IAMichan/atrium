package api_test

import (
	"testing"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
)

func TestPins(t *testing.T) {
	t.Parallel()
	ts := serve(t)
	path := "/v1/chats/" + chatNamed(t, ts, "Sunday football").ID
	var pins struct{ Messages []model.Message }
	if call(t, ts, "GET", path+"/pins", nil, &pins); len(pins.Messages) != 1 {
		t.Fatalf("pinned: %+v", pins)
	}
	first := "/v1/messages/" + pins.Messages[0].ID + "/pin"
	if code := call(t, ts, "DELETE", first, nil, nil); code != 204 {
		t.Errorf("unpinning returned %d", code)
	}
	if call(t, ts, "GET", path+"/pins", nil, &pins); len(pins.Messages) != 0 {
		t.Errorf("still pinned: %+v", pins)
	}
	if code := call(t, ts, "PUT", first, map[string]any{"seconds": 60}, nil); code != 400 {
		t.Errorf("a minute returned %d", code)
	}
	if code := call(t, ts, "PUT", first, map[string]any{"seconds": 86400}, nil); code != 204 {
		t.Errorf("pinning returned %d", code)
	}
}

func TestAnAgentPinsAfterAYes(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "ask")
	c := startMCP(t, dir)
	var pins struct{ Messages []struct{ ID string } }
	c.must("list_pinned_messages", map[string]any{"chat_id": chatNamed(t, ts, "Sunday football").ID}, &pins)
	if len(pins.Messages) != 1 {
		t.Fatalf("pinned: %+v", pins)
	}
	yes := answerNext(t, ts, "accepted")
	c.must("pin_message", map[string]any{"message_id": pins.Messages[0].ID, "days": 30}, nil)
	if act := <-yes; act.Kind != "pin" || act.Seconds != 30*24*3600 {
		t.Errorf("the person saw %+v", act)
	}
}

func TestEvents(t *testing.T) {
	t.Parallel()
	ts := serve(t)
	path := "/v1/chats/" + chatNamed(t, ts, "Sunday football").ID + "/events"
	soon := time.Now().Add(time.Hour).UnixMilli()
	for _, c := range []struct {
		in   map[string]any
		want int
	}{
		{map[string]any{"name": "Training", "start": soon, "end": soon + 1000, "link": "https://example.com"}, 200},
		{map[string]any{"name": "Training", "start": soon, "end": soon - 1}, 400},
		{map[string]any{"name": "Training", "start": soon, "link": "file:///etc"}, 400},
	} {
		if code := call(t, ts, "POST", path, c.in, nil); code != c.want {
			t.Errorf("%v returned %d", c.in, code)
		}
	}
}

func TestAnAgentPlansAnEventAfterAYes(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "ask")
	c := startMCP(t, dir)
	club := chatNamed(t, ts, "Sunday football")
	yes := answerNext(t, ts, "accepted")
	c.must("send_event", map[string]any{"chat_id": club.ID, "name": "Training", "start": time.Now().Add(48 * time.Hour).Format(time.RFC3339), "place": "Field 2"}, nil)
	if act := <-yes; act.Kind != "chat_event" || act.Name != "Training" || act.At == 0 || act.Text != "Field 2" {
		t.Errorf("the person saw %+v", act)
	}
}

func TestTagsAndPermissions(t *testing.T) {
	t.Parallel()
	ts := serve(t)
	path := "/v1/chats/" + chatNamed(t, ts, "Sunday football").ID
	if code := call(t, ts, "PUT", path+"/tag", map[string]any{"tag": " Left  back "}, nil); code != 200 {
		t.Errorf("a tag returned %d", code)
	}
	var people []model.Person
	call(t, ts, "GET", path+"/members", nil, &people)
	mine, others := "", 0
	for _, p := range people {
		if p.IsMe {
			mine = p.Tag
		} else if p.Tag != "" {
			others++
		}
	}
	if mine != "Left back" || others == 0 {
		t.Errorf("my tag is %q and %d others have one", mine, others)
	}

	var p model.GroupPermissions
	if code := call(t, ts, "PATCH", path+"/permissions", map[string]any{"admins_send": true}, nil); code != 200 {
		t.Errorf("changing returned %d", code)
	}
	if call(t, ts, "GET", path+"/permissions", nil, &p); !p.AdminsSend || !p.AdminsEdit || p.Approve {
		t.Errorf("permissions: %+v", p)
	}
	slack := chatNamed(t, ts, "Neighbourhood swap")
	if code := call(t, ts, "GET", "/v1/chats/"+slack.ID+"/permissions", nil, nil); code != 400 {
		t.Errorf("permissions of a chat that has none returned %d", code)
	}
	var groups []model.Chat
	if call(t, ts, "GET", "/v1/contacts/"+chatNamed(t, ts, "Tom Bakker").ContactID+"/groups", nil, &groups); len(groups) == 0 {
		t.Error("no groups in common")
	}
}

func TestAnAgentChangesPermissionsAfterAYes(t *testing.T) {
	t.Parallel()
	ts, dir := serveAgent(t)
	allow(t, ts, "ask")
	c := startMCP(t, dir)
	yes := answerNext(t, ts, "accepted")
	c.must("set_group_permissions", map[string]any{"chat_id": chatNamed(t, ts, "Sunday football").ID, "approve": true}, nil)
	if act := <-yes; act.Kind != "permissions" || act.Permissions == nil || act.Permissions.Approve == nil || act.Permissions.AdminsAdd != nil {
		t.Errorf("the person saw %+v", act)
	}
}

func TestPrivacyOfAnAccount(t *testing.T) {
	t.Parallel()
	ts := serve(t)
	const privacy = "/v1/accounts/a-demo-whatsapp/privacy"
	var s model.PrivacySettings
	if code := call(t, ts, "PATCH", privacy, map[string]any{"last_seen": "nobody", "timer": 604800}, &s); code != 200 || s.LastSeen != "nobody" || s.Timer == nil || s.ReadReceipts == nil || !*s.ReadReceipts {
		t.Errorf("%d %+v", code, s)
	}
	for _, in := range []map[string]any{{"calls": "nobody"}, {"about": "contacts_except"}, {"timer": 5}, {"timer": 31 * 86400}, {"phone": "nobody"}} {
		if code := call(t, ts, "PATCH", privacy, in, nil); code != 400 {
			t.Errorf("%v returned %d", in, code)
		}
	}
}

func TestPrivacyOfATelegramAccount(t *testing.T) {
	t.Parallel()
	ts := serve(t)
	const privacy = "/v1/accounts/a-demo-telegram/privacy"
	var s map[string]any
	if code := call(t, ts, "PATCH", privacy, map[string]any{"phone": "nobody", "calls": "nobody", "forwards": "contacts", "timer": 31 * 86400}, &s); code != 200 ||
		s["phone"] != "nobody" || s["calls"] != "nobody" || s["forwards"] != "contacts" || s["timer"] != 31*86400.0 {
		t.Errorf("%d %+v", code, s)
	}
	for _, field := range []string{"online", "read_receipts"} {
		if _, there := s[field]; there {
			t.Errorf("Telegram has no %s", field)
		}
	}
	for _, in := range []map[string]any{{"online": "all"}, {"read_receipts": false}, {"photo": "contacts_except"}, {"timer": 90 * 86400}} {
		if code := call(t, ts, "PATCH", privacy, in, nil); code != 400 {
			t.Errorf("%v returned %d", in, code)
		}
	}
	if code := call(t, ts, "GET", "/v1/accounts/a-demo-signal/privacy", nil, nil); code < 400 {
		t.Errorf("Signal returned %d", code)
	}
}
