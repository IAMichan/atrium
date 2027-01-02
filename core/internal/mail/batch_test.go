package mail

import (
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

// Mails of a batch go one at a time and in order, a mail of a person goes before them, and a page that did
// not take one gets it again.
func TestSendManyFromAWebMailbox(t *testing.T) {
	s := open(t, t.TempDir())
	both := &Both{Service: s}
	box, err := s.Add(t.Context(), New{Provider: ProviderOutlook, Email: "a@org.example"})
	if err != nil {
		t.Fatal(err)
	}
	_, _, ch, stop := s.hub.Subscribe(0)
	defer stop()
	var mu sync.Mutex
	var order []string
	running, most := 0, 0
	release := make(chan struct{})
	go func() {
		for e := range ch {
			j, ok := e.Data.(Job)
			if !ok {
				continue
			}
			mu.Lock()
			order = append(order, j.Mail.Text)
			running++
			most = max(most, running)
			first := len(order) == 1
			mu.Unlock()
			go func() {
				if first {
					<-release
				}
				mu.Lock()
				running--
				mu.Unlock()
				_ = s.Jobs().Finish(j.ID, nil, "", false)
			}()
		}
	}()
	var mails []Outgoing
	for i := range 5 {
		mails = append(mails, Outgoing{MailboxID: box.ID, To: []Address{{"", fmt.Sprintf("p%d@example.com", i)}}, Text: fmt.Sprintf("mail %d", i)})
	}
	b, err := both.SendMany(t.Context(), mails, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the first one", func() bool { mu.Lock(); defer mu.Unlock(); return len(order) == 1 })
	if _, err = s.Schedule(t.Context(), Outgoing{MailboxID: box.ID, To: mails[0].To, Text: "of a person"}, 0); err != nil {
		t.Fatal(err)
	}
	close(release)
	eventually(t, "every mail to go", func() bool {
		got, err := both.Batch(t.Context(), b.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range got.Mails {
			if m.State != OutSent {
				return false
			}
		}
		return len(s.mustOutbox(t)) == 0
	})
	mu.Lock()
	defer mu.Unlock()
	if got := strings.Join(order, ", "); most != 1 || got != "mail 0, of a person, mail 1, mail 2, mail 3, mail 4" {
		t.Errorf("%d at once: %s", most, got)
	}
}

func TestABatchThatIsCancelled(t *testing.T) {
	s := open(t, t.TempDir())
	both := &Both{Service: s}
	box, err := s.Add(t.Context(), New{Provider: ProviderOutlook, Email: "a@org.example"})
	if err != nil {
		t.Fatal(err)
	}
	one := Outgoing{MailboxID: box.ID, To: []Address{{"", "x@example.com"}}, Text: "Hi"}
	at := inAn(time.Hour)
	b, err := both.SendMany(t.Context(), []Outgoing{one, one}, at, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if gap := b.Mails[1].SendAt - b.Mails[0].SendAt; b.Mails[0].SendAt != at || gap != time.Minute.Milliseconds() {
		t.Errorf("times: %+v", b.Mails)
	}
	if err = s.CancelPlanned(t.Context(), b.Mails[0].ID, false); err != nil {
		t.Fatal(err)
	}
	got, err := both.Batch(t.Context(), b.ID)
	if err != nil || got.Mails[0].State != OutGone || got.Mails[1].State != OutWaiting {
		t.Errorf("%v %+v", err, got)
	}
	if _, err = both.SendMany(t.Context(), make([]Outgoing, MaxBatch+1), 0, 0); err == nil {
		t.Error("too many mails")
	}
}

// A page that was too slow gets the mail again by itself. One that asks the person something does not.
func TestThePageGetsAMailAgain(t *testing.T) {
	s := open(t, t.TempDir())
	box, err := s.Add(t.Context(), New{Provider: ProviderOutlook, Email: "a@org.example"})
	if err != nil {
		t.Fatal(err)
	}
	_, _, ch, stop := s.hub.Subscribe(0)
	defer stop()
	go func() {
		for e := range ch {
			if j, ok := e.Data.(Job); ok && j.Mail.Text == "slow" {
				_ = s.Jobs().Finish(j.ID, nil, "The page was too slow. Nothing was sent.", false)
			} else if ok {
				_ = s.Jobs().Refuse(j.ID, "The page asks something first. Nothing was sent.")
			}
		}
	}()
	for text, want := range map[string]string{"slow": OutWaiting, "asks": OutFailed} {
		p, err := s.Schedule(t.Context(), Outgoing{MailboxID: box.ID, To: []Address{{"", "x@example.com"}}, Text: text}, 0)
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, text, func() bool {
			now, err := s.OutboxItem(t.Context(), p.ID)
			return err == nil && now.Error != "" && now.State == want
		})
	}
}
