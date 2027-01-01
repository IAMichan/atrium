package store

import (
	"strings"
	"testing"

	"github.com/IAMichan/atrium/core/internal/model"
)

func riskKinds(m *model.Message) string {
	var out []string
	for _, w := range m.Warnings {
		out = append(out, w.Kind)
	}
	return strings.Join(out, " ")
}

const (
	newNumber = "Hoi mam, mijn telefoon is kapot, dit is mijn nieuwe nummer"
	sendCode  = "Can you send me the code that you just got by SMS?"
)

func TestWarningsDependOnWhoWrote(t *testing.T) {
	s := open(t)
	at := now()
	stranger := dm(t, s, "whatsapp", "31600000001", "Unknown")
	friend := dm(t, s, "whatsapp", "31600000002", "Ann")
	add(t, s, NewMessage{ID: "old", ChatID: friend.ID, IsMe: true, Timestamp: at - 20*day, Text: "See you tomorrow"})

	got := add(t, s, NewMessage{ID: "s1", ChatID: stranger.ID, SenderID: "31600000001", Timestamp: at, Text: newNumber})
	if riskKinds(got) != "new_number" {
		t.Errorf("a stranger: %+v", got.Warnings)
	}
	// Whoever is being tricked answers, and that is no reason to stop warning.
	add(t, s, NewMessage{ID: "s2", ChatID: stranger.ID, IsMe: true, Timestamp: at + 1, Text: "Oh no! What happened?"})
	if got = must[*model.Message](t)(s.GetMessage(t.Context(), "s1")); riskKinds(got) != "new_number" {
		t.Errorf("after an answer: %+v", got.Warnings)
	}
	if got = add(t, s, NewMessage{ID: "f1", ChatID: friend.ID, SenderID: "31600000002", Timestamp: at, Text: newNumber}); riskKinds(got) != "" {
		t.Errorf("a friend: %+v", got.Warnings)
	}
	// The account of a friend can be stolen.
	if got = add(t, s, NewMessage{ID: "f2", ChatID: friend.ID, SenderID: "31600000002", Timestamp: at + 2, Text: sendCode}); riskKinds(got) != "code" {
		t.Errorf("a code, asked by a friend: %+v", got.Warnings)
	}
	if got = add(t, s, NewMessage{ID: "mine", ChatID: friend.ID, IsMe: true, Timestamp: at + 3, Text: sendCode}); riskKinds(got) != "" {
		t.Errorf("an own message: %+v", got.Warnings)
	}
}

func TestWarningsAboutLinksAndFiles(t *testing.T) {
	s := open(t)
	c := dm(t, s, "telegram", "p1", "Kim")
	for i, x := range []struct {
		html, file, want string
	}{
		{`See <a href="https://evil.example/login">www.bank.nl</a>`, "", "link"},
		{`See <a class="x" href="https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.bank.nl%2Fa&amp;h=1">www.bank.nl/a</a>`, "", ""},
		{`See <a href="https://t.co/abc">www.bank.nl</a>`, "", ""},
		{`See <a href="https://paypa1.com">this</a>`, "", "lookalike"},
		{``, "invoice.pdf.exe", "file"},
		{``, "invoice.pdf", ""},
	} {
		n := NewMessage{ID: "x" + string(rune('a'+i)), ChatID: c.ID, SenderID: "p1", Timestamp: now(), Text: "See this", HTML: x.html}
		if x.file != "" {
			n.Kind, n.Attachments = "media", []model.Attachment{{ID: "f", Kind: "file", Name: x.file}}
		}
		if got := add(t, s, n); riskKinds(got) != x.want {
			t.Errorf("%s%s: %+v, want %q", x.html, x.file, got.Warnings, x.want)
		}
	}
}

func TestAMessageThatIsFine(t *testing.T) {
	s, ctx := open(t), t.Context()
	c := dm(t, s, "whatsapp", "p1", "Kim")
	add(t, s, NewMessage{ID: "m1", ChatID: c.ID, SenderID: "p1", Timestamp: now() - 1000, Text: sendCode})
	marked := func() bool { t.Helper(); return must[*model.Chat](t)(s.GetChat(ctx, c.ID)).LastMessage.Suspicious }
	if !marked() {
		t.Error("the chat has no mark")
	}
	list, _, err := s.ListChats(ctx, ChatFilter{})
	if err != nil || len(list) != 1 || !list[0].LastMessage.Suspicious {
		t.Errorf("the list has no mark: %v", err)
	}
	if got := must[*model.Message](t)(s.SetFine(ctx, "m1", true)); got.Fine == 0 || len(got.Warnings) > 0 || marked() {
		t.Errorf("still warns: %+v", got)
	}
	if got := must[*model.Message](t)(s.SetFine(ctx, "m1", false)); got.Fine != 0 || len(got.Warnings) != 1 || !marked() {
		t.Errorf("does not warn again: %+v", got)
	}
	// What changes afterwards has to be looked at again.
	must[*model.Message](t)(s.SetFine(ctx, "m1", true))
	if got := must[*model.Message](t)(s.EditMessage(ctx, "m1", sendCode+" Quick!", "", now()+1000)); len(got.Warnings) != 1 || !marked() {
		t.Errorf("an edit keeps it fine: %+v", got)
	}
	if _, err = s.SetFine(ctx, "nothing", true); err != ErrNotFound {
		t.Errorf("a message that is not there: %v", err)
	}
}

func TestGroupsAndChannels(t *testing.T) {
	s, ctx := open(t), t.Context()
	parcel := "Your parcel is on hold, confirm your address: https://post.example/x"
	for _, x := range []struct{ network, kind, want string }{{"whatsapp", "group", "pressure"}, {"slack", "group", ""}, {"telegram", "channel", ""}, {"whatsapp", "status", ""}} {
		c := dm(t, s, x.network, "r-"+x.network+x.kind, "Room")
		if _, err := s.w.ExecContext(ctx, `UPDATE chats SET kind = ? WHERE id = ?`, x.kind, c.ID); err != nil {
			t.Fatal(err)
		}
		if got := add(t, s, NewMessage{ID: x.network + x.kind, ChatID: c.ID, SenderID: "new", Timestamp: now(), Text: parcel}); riskKinds(got) != x.want {
			t.Errorf("%s %s: %+v, want %q", x.network, x.kind, got.Warnings, x.want)
		}
	}
}
