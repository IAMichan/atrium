package sync

import "testing"

func TestSameServer(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{
		{oldStandardServer, StandardServer, true},
		{StandardServer, oldStandardServer, true},
		{"https://sync.example.org", "https://sync.example.org", true},
		{"https://sync.example.org", StandardServer, false},
		{"https://sync.example.org", oldStandardServer, false},
	} {
		if got := SameServer(c.a, c.b); got != c.want {
			t.Errorf("SameServer(%q, %q) = %v", c.a, c.b, got)
		}
	}
}
