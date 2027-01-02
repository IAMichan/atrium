package push

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestReadingTakesTheNotificationAway(t *testing.T) {
	synctest.Test(t, testReadingTakesTheNotificationAway)
}

func testReadingTakesTheNotificationAway(t *testing.T) {
	w, ctx := start(t), context.Background()
	w.Store.OnRead = w.Read
	d := w.phone.device("phone", true)
	d.Reads = true
	w.add(d)
	read := func() {
		t.Helper()
		if _, err := w.Store.MarkChatRead(ctx, w.bob.ID); err != nil {
			t.Fatal(err)
		}
	}
	w.says("Hello")
	synctest.Wait()
	first := w.phone.notes()[0].Batch
	if first == 0 {
		t.Fatal("no batch for the phone to clear")
	}
	message := w.told("Bob: Hello", 0)
	message.Batch = first
	w.expect(message)
	read()
	read()
	synctest.Wait()
	clear := note{Chat: w.bob.ID, Read: true, Batch: first}
	if got := w.phone.notes(); !reflect.DeepEqual(got, []note{clear}) {
		t.Fatalf("read did not go out immediately: %+v", got)
	}
	w.expect(clear)
	read()
	w.expect()

	// A read goes between consecutive batches even when the next message comes right away.
	w.says("Hello")
	synctest.Wait()
	second := w.phone.notes()[0].Batch
	read()
	w.says("New")
	synctest.Wait()
	got := w.phone.notes()
	if len(got) != 3 || second <= first || got[1].Batch != second || !got[1].Read ||
		got[2].Batch <= second || got[2].Body != "Bob: New" {
		t.Fatalf("wrong order: %+v", got)
	}
	read()
	w.expect(got[0], got[1], got[2], note{Chat: w.bob.ID, Read: true, Batch: got[2].Batch})

	// A page from before this would show it as a message.
	d.Reads = false
	w.add(d)
	w.says("Hello")
	w.expect(w.told("Bob: Hello", 0))
	read()
	w.expect()

	d.Reads = true
	if !d.takesReads() {
		t.Error("Chrome takes it")
	}
	for _, address := range []string{"https://web.push.apple.com/a", "https://updates.push.services.mozilla.com/a"} {
		if d.Endpoint = address; d.takesReads() {
			t.Error(address)
		}
	}
}

func TestReadWithNextVisiblePush(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		w := start(t)
		w.Store.OnRead = w.Read
		d := w.phone.device("phone", true)
		d.Endpoint = "https://web.push.apple.com/abc"
		d.Reads = true
		w.add(d)
		w.says("one")
		synctest.Wait()
		w.says("two")
		synctest.Wait()
		if _, err := w.Store.MarkChatRead(t.Context(), w.bob.ID); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		got := w.phone.notes()
		if len(got) != 2 || got[0].Batch == 0 || got[0].Batch != got[1].Batch {
			t.Fatalf("expected two messages and no separate read: %+v", got)
		}
		w.says("three")
		synctest.Wait()
		got = w.phone.notes()
		if len(got) != 3 || got[2].Batch == got[0].Batch || !slices.Equal(got[2].Cleared, []int64{got[0].Batch}) {
			t.Fatalf("next notification did not clear just the old messages: %+v", got)
		}
	})
}

// unreadBut is mail of which these were read.
func unreadBut(read map[string]bool) func(context.Context, []string) ([]string, error) {
	return func(_ context.Context, ids []string) ([]string, error) {
		return slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return read[id] }), nil
	}
}

func TestReadingMailTakesTheNotificationAway(t *testing.T) {
	synctest.Test(t, testReadingMailTakesTheNotificationAway)
}

func testReadingMailTakesTheNotificationAway(t *testing.T) {
	w := start(t)
	read, broken := map[string]bool{}, false
	w.Unread = func(ctx context.Context, ids []string) ([]string, error) {
		if broken {
			return nil, errors.New("broken")
		}
		return unreadBut(read)(ctx, ids)
	}
	d := w.phone.device("phone", true)
	d.Mail, d.Reads = true, true
	w.add(d)
	letter := func(id string) Letter { return Letter{ID: id, From: "Ann", Subject: "Plan", Unread: true} }
	told := func(id string) note { return note{Title: "Ann", Body: "Plan", Mail: "mail:" + id} }
	reads := func(ids ...string) {
		for _, id := range ids {
			read[id] = true
		}
		w.MailChanged()
		w.MailChanged()
	}

	w.Mail("b1", "", []Letter{letter("a")})
	w.expect(told("a"))
	w.MailChanged() // something else
	w.expect()
	broken = true
	w.MailChanged()
	w.expect() // not known is not read
	broken = false
	reads("a")
	w.expect(note{Mail: "mail:a", Read: true})
	reads("a")
	w.expect()

	// One about more mails stays until all of them were read.
	w.Mail("b1", "", []Letter{letter("b"), letter("c")})
	w.expect(note{Title: "2 new mails", Body: "Ann", Mail: "mailbox:b1", IDs: []string{"b", "c"}})
	reads("b")
	w.expect()
	reads("c")
	w.expect(note{Mail: "mailbox:b1", Read: true})

	// A newer one takes its place, and is about other mails.
	w.Mail("b1", "", []Letter{letter("d"), letter("e")})
	w.expect(note{Title: "2 new mails", Body: "Ann", Mail: "mailbox:b1", IDs: []string{"d", "e"}})
	w.Mail("b1", "", []Letter{letter("f"), letter("g")})
	w.expect(note{Title: "2 new mails", Body: "Ann", Mail: "mailbox:b1", IDs: []string{"f", "g"}})
	reads("d", "e")
	w.expect()

	// A rule told of mail that it marked as read: that is no reason to take it away.
	w.Mail("b1", "", []Letter{{ID: "h", From: "Ann", Subject: "Plan"}})
	w.expect(told("h"))
	reads("h")
	w.expect()

	// This browser cannot be told.
	d.Reads = false
	w.add(d)
	w.Mail("b1", "", []Letter{letter("i")})
	w.expect(told("i"))
	reads("i")
	w.expect()
}

func TestTheIdsOfMailGoBeforeItsText(t *testing.T) {
	n := note{Title: "40 new mails", Body: "Ann, Bob", Mail: "mailbox:b1"}
	for range 40 {
		n.IDs = append(n.IDs, strings.Repeat("a", 150))
	}
	plain, err := n.plain(maxPlain)
	if err != nil || len(plain) > maxPlain || strings.Contains(string(plain), "aaa") || !strings.Contains(string(plain), "Ann, Bob") {
		t.Errorf("%d bytes: %s, %v", len(plain), plain, err)
	}
}

// An iPhone may get no message that shows nothing, so mail that was read goes with the next one.
func TestAnIPhoneHearsOfReadMailWithTheNext(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		w := start(t)
		read := map[string]bool{}
		w.Unread = unreadBut(read)
		d := w.phone.device("phone", true)
		d.Endpoint, d.Mail, d.Reads = "https://web.push.apple.com/a", true, true
		w.add(d)
		mail := func(id string, count int) note {
			t.Helper()
			w.Mail("b1", "", []Letter{{ID: id, From: "Ann", Subject: "Plan", Unread: true}})
			time.Sleep(time.Minute)
			synctest.Wait()
			got := w.phone.notes()
			if len(got) != count {
				t.Fatalf("got %d messages, not %d: %+v", len(got), count, got)
			}
			return got[count-1]
		}
		a := mail("a", 1)
		b := mail("b", 2)
		if a.Batch == 0 || a.Batch == b.Batch || len(b.Cleared) > 0 {
			t.Errorf("nothing was read yet: %+v, %+v", a, b)
		}
		read["a"] = true
		w.MailChanged()
		time.Sleep(time.Minute)
		// Only the one that was read, and nothing came by itself.
		if c := mail("c", 3); !slices.Equal(c.Cleared, []int64{a.Batch}) {
			t.Errorf("cleared %v, not %d", c.Cleared, a.Batch)
		}
	})
}
