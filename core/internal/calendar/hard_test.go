package calendar

import (
	"strings"
	"testing"
	"time"
)

// Anybody can send an appointment or share a calendar. A rule that cannot be counted with still shows its
// first time, and takes nothing from the rest.
func TestRulesThatAreMadeToBreakIt(t *testing.T) {
	t.Parallel()
	event := func(uid, rule string) string {
		return strings.Join([]string{"BEGIN:VEVENT", "UID:" + uid, "SUMMARY:" + uid, "DTSTART:20260601T100000Z", "RRULE:" + rule, "END:VEVENT"}, "\r\n")
	}
	for _, rule := range []string{
		"FREQ=YEARLY;BYDAY=99MO", "FREQ=MONTHLY;BYDAY=-9TU", "FREQ=YEARLY;BYMONTH=2;BYDAY=30WE", "FREQ=MONTHLY;BYDAY=0MO",
		"FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;INTERVAL=-1", "FREQ=DAILY;INTERVAL=9223372036854775807", "FREQ=YEARLY;INTERVAL=99999",
		"FREQ=YEARLY;BYWEEKNO=99", "FREQ=YEARLY;BYYEARDAY=-999", "FREQ=MONTHLY;BYSETPOS=999999", "FREQ=MONTHLY;BYMONTHDAY=99",
	} {
		got := starts(expandAll(t, read(t, ics(event("bad", rule), event("good", "FREQ=DAILY;COUNT=2"))), day("2026-05-01"), day("2026-07-01"), time.UTC))
		if !strings.Contains(got, "0602T1000") {
			t.Errorf("%s: %q", rule, got)
		}
	}
}
