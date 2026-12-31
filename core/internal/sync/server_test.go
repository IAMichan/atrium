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

func TestKnownCloud(t *testing.T) {
	for want, c := range map[string]Credentials{
		standardCloud:           {Server: oldStandardServer},
		"https://cloud.own":     {Server: "https://sync.own", CloudAt: "https://cloud.own"},
		"https://moved.infaris": {Server: StandardServer, CloudAt: "https://moved.infaris"},
		"":                      {Server: "https://sync.own"},
	} {
		if got := c.cloudKnown(); got != want {
			t.Errorf("%s: %q", c.Server, got)
		}
	}
}
