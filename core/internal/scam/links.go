package scam

import (
	"net/url"
	"regexp"
	"slices"
	"strings"

	"golang.org/x/net/idna"
	"golang.org/x/net/publicsuffix"
)

// Site is the part of a host that somebody registered: news.shop.co.uk is of shop.co.uk.
func Site(host string) string {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if s, err := publicsuffix.EffectiveTLDPlusOne(host); err == nil {
		return s
	}
	return host
}

// Unwrap finds the real address in a link that a mail filter or a network rewrote.
func Unwrap(u *url.URL) *url.URL {
	host, q := strings.ToLower(u.Hostname()), u.Query()
	inner := ""
	switch {
	case strings.HasSuffix(host, ".safelinks.protection.outlook.com"):
		inner = q.Get("url")
	case host == "www.google.com" && u.Path == "/url":
		inner = q.Get("q") + q.Get("url")
	case host == "statics.teams.cdn.office.net":
		inner = q.Get("url")
	case host == "l.facebook.com" || host == "lm.facebook.com" || host == "l.messenger.com" || host == "l.instagram.com":
		inner = q.Get("u")
	case host == "urldefense.com" || host == "urldefense.proofpoint.com":
		if _, rest, ok := strings.Cut(u.Path, "/v3/__"); ok {
			inner, _, _ = strings.Cut(rest, "__")
		}
	}
	if in, err := url.Parse(inner); err == nil && in.Host != "" {
		return in
	}
	return u
}

// ShownHost is for text that is a web address and nothing else.
var ShownHost = regexp.MustCompile(`(?i)^(?:https?://)?((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}]{2,})(?::\d+)?(?:[/?#]\S*)?$`)

// fileEnds are ends of file names that are also a top level domain.
var fileEnds = []string{"zip", "mov", "md", "py", "sh", "rs", "pl", "ps", "ai"}

// RealTop leaves out text that only looks like a domain, such as "report.pdf" or "Node.js".
func RealTop(host string) bool {
	top := host[strings.LastIndexByte(host, '.')+1:]
	if slices.Contains(fileEnds, top) {
		return false
	}
	return isTop(top)
}

// ASCIIHost is a host as DNS has it.
func ASCIIHost(host string) string {
	if a, err := idna.Lookup.ToASCII(host); err == nil {
		return a
	}
	return strings.ToLower(host)
}

// ShownDomain shows a domain in the letters it has, together with what it really is.
func ShownDomain(host string) string {
	if u, err := idna.ToUnicode(host); err == nil && u != host {
		return u + " (" + host + ")"
	}
	return host
}
