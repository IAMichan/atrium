package calendar

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/teambition/rrule-go"

	"github.com/IAMichan/atrium/core/internal/ical"
)

func expandAll(t *testing.T, cal *ical.Part, from, to time.Time, here *time.Location) []Event {
	t.Helper()
	list, err := expand(t.Context(), cal, from, to, here)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

// times without end in a file: rules that have none, and the same day over and over.
var endless = []string{
	"FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "FREQ=MONTHLY;BYDAY=5MO;BYSETPOS=300",
	"FREQ=WEEKLY;BYMONTH=4;BYMONTHDAY=31", "FREQ=YEARLY;INTERVAL=4;BYMONTH=2;BYMONTHDAY=29",
	"FREQ=DAILY;BYMONTH=2;BYMONTHDAY=" + strings.Repeat("30,", 50_000) + "30",
}

func TestARuleWithoutTimesIsSoonDone(t *testing.T) {
	for _, rule := range endless {
		cal := read(t, ics("BEGIN:VEVENT", "UID:a", "DTSTART:20260101T090000Z", "RRULE:"+rule, "END:VEVENT"))
		steps := 0
		began := time.Now()
		walk(rule, day("2026-01-01"), true, 2028, func(at time.Time, _ func(time.Time, time.Time) bool) bool { steps++; return at.Year() < 2028 })
		if steps > 0 {
			t.Errorf("%.60s has a time", rule)
		}
		if took := time.Since(began); took > time.Second {
			t.Errorf("%.60s: %v", rule, took)
		}
		if list := expandAll(t, cal, day("2026-01-01"), day("2027-01-01"), time.UTC); len(list) != 0 {
			t.Errorf("%.60s: %+v", rule, list)
		}
	}
}

func TestReadingACalendarStops(t *testing.T) {
	lines := []string{}
	for i := range 20_000 {
		lines = append(lines, "BEGIN:VEVENT", fmt.Sprintf("UID:%d", i), "DTSTART:20260101T090000Z", "RRULE:"+endless[0], "END:VEVENT")
	}
	cal := read(t, ics(lines...))
	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(50*time.Millisecond, cancel)
	began := time.Now()
	if _, err := expand(ctx, cal, day("2026-01-01"), day("2027-01-01"), time.UTC); !errors.Is(err, context.Canceled) {
		t.Errorf("%v", err)
	}
	if took := time.Since(began); took > 2*time.Second {
		t.Errorf("it went on for %v", took)
	}
}

func TestLongFilesGetATimeLimit(t *testing.T) {
	had := expandFor
	expandFor = time.Millisecond
	defer func() { expandFor = had }()
	cal := read(t, ics("BEGIN:VEVENT", "UID:a", "DTSTART:20000101T090000Z", "RRULE:FREQ=DAILY", "END:VEVENT"))
	if _, err := expand(t.Context(), cal, day("2026-01-01"), day("2027-01-01"), time.UTC); !errors.Is(err, errTooMuch) {
		t.Errorf("%v", err)
	}
}

// The rules are followed 400 years at a time later than they are written. That gives the same times.
func TestRulesHaveTheSameTimes(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	pick := func(list ...string) string { return list[r.IntN(len(list))] }
	last := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	for range 1500 {
		clock := time.Date(1995+r.IntN(35), time.Month(1+r.IntN(12)), 1+r.IntN(31), r.IntN(24), 30, 0, 0, time.UTC)
		rule := "FREQ=" + pick("DAILY", "WEEKLY", "MONTHLY", "YEARLY") + pick("", "", ";INTERVAL=2", ";INTERVAL=3", ";INTERVAL=5") + pick("", "", ";COUNT=40") +
			pick("", "", ";BYDAY=MO,WE", ";BYDAY=FR", ";BYDAY=SU,MO,TU") + pick("", "", ";BYMONTH=2", ";BYMONTH=3,10") + pick("", "", ";BYMONTHDAY=29", ";BYMONTHDAY=-1", ";BYMONTHDAY=13,31") +
			pick("", "", ";WKST=SU") + pick("", "", "", ";BYSETPOS=-1", ";BYSETPOS=1,2") + pick("", "", "", ";BYWEEKNO=1,53", ";BYYEARDAY=60,-1")
		o, err := rrule.StrToROption(rule)
		if err != nil {
			t.Fatal(rule, err)
		}
		o.Dtstart = clock
		plain, err := rrule.NewRRule(*o)
		if err != nil {
			t.Fatal(rule, err)
		}
		var want, got []time.Time
		for next, n := plain.Iterator(), 0; n < maxSteps; n++ {
			at, ok := next()
			if !ok || !at.Before(last) {
				break
			}
			want = append(want, at)
		}
		walk(rule, clock, false, last.Year(), func(at time.Time, _ func(time.Time, time.Time) bool) bool {
			if !at.Before(last) {
				return false
			}
			got = append(got, at)
			return true
		})
		if !slices.EqualFunc(got, want, time.Time.Equal) {
			t.Errorf("%s from %s: %d times, not %d", rule, clock, len(got), len(want))
		}
	}
}
