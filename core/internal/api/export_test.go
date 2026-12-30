package api

import (
	"maps"
	"strings"
)

// OpenReads are the routes that a browser can read from an always-on Atrium.
func OpenReads() (out []string) {
	for _, list := range []map[string]bool{remoteRoutes, calendarRoutes, calendarAccountRoutes, mailRoutes, voiceRoutes} {
		for pattern := range maps.Keys(list) {
			if path, ok := strings.CutPrefix(pattern, "GET "); ok {
				out = append(out, path)
			}
		}
	}
	return out
}
