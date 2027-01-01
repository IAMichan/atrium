package mail

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/emersion/go-imap/v2"
)

func TestWarningsAboutWhatAMailSays(t *testing.T) {
	passed := &authResult{DMARC: "pass"}
	failed := &authResult{DMARC: "none"}
	blocked := "Your account has been blocked. Verify now: https://login.example/x"
	for _, c := range []struct {
		name string
		c    inspector
		want string
	}{
		{"brand", inspector{m: &Message{From: Address{"PostNL", "info@track-it.example"}}, auth: passed}, "brand"},
		{"the brand itself", inspector{m: &Message{From: Address{"PostNL", "info@mail.postnl.nl"}}}, ""},
		{"a company about its own account", inspector{m: &Message{From: Address{"Shop", "info@login.example"}, Text: blocked}, auth: passed}, ""},
		{"nothing is known", inspector{m: &Message{From: Address{"Shop", "info@login.example"}, Text: blocked}}, ""},
		{"not confirmed", inspector{m: &Message{From: Address{"Shop", "info@login.example"}, Text: blocked}, auth: failed}, "pressure"},
		{"a free address", inspector{m: &Message{From: Address{"Shop", "shop.help@gmail.com"}, Text: blocked}, auth: passed}, "pressure"},
		{"another bank account, from somebody known", inspector{m: &Message{From: Address{"Ann", "ann@bakery.example"}, Text: "Our bank details have changed."}, sent: 3}, "bank"},
		{"a newsletter", inspector{m: &Message{From: Address{"Coins", "news@coins.example"}, List: true, Text: "Bitcoin trading with guaranteed profit of 20%"}}, ""},
		{"in an older mail", inspector{m: &Message{From: Address{"Ann", "ann@bakery.example"}, Text: "No way!\n> Invest in bitcoin, guaranteed profit of 20%"}}, ""},
		{"gift cards", inspector{m: &Message{From: Address{"The Boss", "boss@firm.example"}, Text: "Please buy 5 gift cards for me, it is urgent"}}, "money"},
		{"a page as file", inspector{m: &Message{From: Address{"Kim", "kim@firm.example"}, Attachments: []Attachment{{Name: "Invoice.HTML"}}}}, "file"},
		{"a page of somebody known", inspector{m: &Message{From: Address{"Kim", "kim@firm.example"}, Attachments: []Attachment{{Name: "page.html"}}}, sent: 1}, ""},
		{"a program in disguise", inspector{m: &Message{From: Address{"Kim", "kim@firm.example"}, Attachments: []Attachment{{Name: "a.pdf"}, {Name: "b.pdf.exe"}}}, sent: 1}, "file"},
	} {
		var kinds []string
		for _, w := range c.c.content() {
			kinds = append(kinds, w.Kind)
		}
		if got := strings.Join(kinds, " "); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestTheListMarksMailThatMayBeATrick(t *testing.T) {
	p := startProvider(t, modern...)
	p.deliver(t, "INBOX", plainMail("Ann Baker <ann@bakery.example>", "Bread", "Are you coming?"))
	// This one shows only in the whole message.
	p.deliver(t, "INBOX", htmlMail("", "Kim <kim@firm.example>", "Document", strings.Repeat("Some words. ", 60)+`<a href="https://evil.example/login">www.bank.example</a>`))
	p.deliver(t, "INBOX", plainMail("PayPal <service@paypa1.com>", "Account", "Hello"))
	s := open(t, t.TempDir())
	p.add(t, s)
	marks := func() string {
		t.Helper()
		var out []string
		for _, m := range s.mustList(t, Query{}) {
			if m.Suspicious {
				out = append(out, m.Subject)
			}
		}
		return fmt.Sprint(out)
	}
	eventually(t, "the marks", func() bool { return marks() == "[Account Document]" || marks() == "[Document Account]" })

	var id string
	for _, m := range s.mustList(t, Query{}) {
		if m.Subject == "Document" {
			id = m.ID
		}
	}
	look := func(fine bool, warnings int) {
		t.Helper()
		in, err := s.Insight(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, w := range in.Warnings {
			if w.Level == LevelCaution {
				n++
			}
		}
		if in.Fine != fine || n != warnings {
			t.Errorf("fine %v with %+v, want %v with %d", in.Fine, in.Warnings, fine, warnings)
		}
	}
	look(false, 1)
	if err := s.SetFine(t.Context(), id, true); err != nil {
		t.Fatal(err)
	}
	look(true, 0)
	if got := marks(); got != "[Account]" {
		t.Errorf("after it was called fine: %s", got)
	}
	if err := s.SetFine(t.Context(), id, false); err != nil {
		t.Fatal(err)
	}
	look(false, 1)
	if got := marks(); !strings.Contains(got, "Document") {
		t.Errorf("after taking that back: %s", got)
	}
	// Mail from before there were verdicts is judged too, without opening it.
	if _, err := s.db.w.ExecContext(t.Context(), `DELETE FROM verdicts`); err != nil {
		t.Fatal(err)
	}
	if got := marks(); got != "[Account]" {
		t.Errorf("without verdicts: %s", got)
	}
	m, err := s.db.message(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.catchUp(t.Context(), m.MailboxID, m.FolderID); err != nil {
		t.Fatal(err)
	}
	if got := marks(); !strings.Contains(got, "Document") {
		t.Errorf("after catching up: %s", got)
	}
	// Every place that gives messages has the mark, or one of them takes it away from the others.
	over, err := s.Overview(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	who, err := s.Person(t.Context(), "kim@firm.example")
	if err != nil {
		t.Fatal(err)
	}
	one, err := s.Get(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	for place, list := range map[string][]Message{"overview": over.Unread.Messages, "person": who.Messages, "message": {*one}} {
		if !slices.ContainsFunc(list, func(m Message) bool { return m.ID == id && m.Suspicious }) {
			t.Errorf("no mark in the %s", place)
		}
	}
	// What was sent by the person has no mark.
	p.deliver(t, "Sent", plainMail(me, "Bitcoin", "Invest in bitcoin, guaranteed profit of 20%"), imap.FlagSeen)
	if err := s.Refresh(t.Context(), Query{Role: RoleSent}); err != nil {
		t.Fatal(err)
	}
	for _, m := range s.mustList(t, Query{Role: RoleSent}) {
		if m.Suspicious {
			t.Errorf("an own mail has a mark: %+v", m)
		}
	}
}
