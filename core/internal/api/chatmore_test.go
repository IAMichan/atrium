package api_test

import (
	"testing"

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
