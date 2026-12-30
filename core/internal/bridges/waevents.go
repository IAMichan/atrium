package bridges

import (
	"html"
	"regexp"
	"strings"
	"time"

	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/format"

	"github.com/IAMichan/atrium/core/internal/model"
)

// The connector of WhatsApp writes an event as text with this layout (convertEventMessage there). What
// people type cannot look like it: the connector never lets a <time> through from a message.
var (
	waEvent      = regexp.MustCompile(`(?s)^<h4>(.*?)</h4>(.*)$`)
	waEventTimes = regexp.MustCompile(`(?s)^\s*<p>\s*Start time: <time datetime="([^"]+)">[^<]*</time>(?:\s*<br\s*/?>\s*End time: <time datetime="([^"]+)">[^<]*</time>)?\s*</p>`)
	waEventPlace = regexp.MustCompile(`(?s)^\s*<p>Location: (.*?)</p>`)
	waEventLink  = regexp.MustCompile(`(?s)\s*<p>Join link: <a href="([^"]*)">[^<]*</a></p>\s*$`)
	waEventNotes = regexp.MustCompile(`(?s)^\s*<p>(.*)</p>\s*$`)
)

const waCanceled = "<span> (Canceled)</span>"

// eventOf reads the event in a message, nil when it is something else.
func (mx *localMX) eventOf(mc *event.MessageEventContent) *model.ChatEvent {
	if mx.network != "whatsapp" || mc.Format != event.FormatHTML || len(mc.FormattedBody) > maxStoredText {
		return nil
	}
	return parseWAEvent(mc.FormattedBody)
}

func parseWAEvent(body string) *model.ChatEvent {
	head := waEvent.FindStringSubmatch(strings.TrimSpace(body))
	if head == nil {
		return nil
	}
	rest := head[2]
	times := waEventTimes.FindStringSubmatch(rest)
	if times == nil {
		return nil
	}
	start, err := time.Parse(time.RFC3339, times[1])
	if err != nil {
		return nil
	}
	name, canceled := strings.CutSuffix(strings.TrimSpace(head[1]), waCanceled)
	e := &model.ChatEvent{Name: firstNonEmpty(strings.TrimSpace(html.UnescapeString(name)), "Event"), Start: start.UnixMilli(), Canceled: canceled}
	if end, err := time.Parse(time.RFC3339, times[2]); err == nil && end.After(start) {
		e.End = end.UnixMilli()
	}
	rest = rest[len(times[0]):]
	if link := waEventLink.FindStringSubmatchIndex(rest); link != nil {
		e.Link = safeLink(html.UnescapeString(rest[link[2]:link[3]]))
		rest = rest[:link[0]]
	}
	if place := waEventPlace.FindStringSubmatch(rest); place != nil {
		e.Place = strings.TrimSpace(html.UnescapeString(place[1]))
		rest = rest[len(place[0]):]
	}
	if notes := waEventNotes.FindStringSubmatch(rest); notes != nil {
		e.Notes = strings.TrimSpace(format.HTMLToText(notes[1]))
	}
	return e
}

// safeLink keeps only addresses of the web.
func safeLink(link string) string {
	if strings.HasPrefix(link, "https://") || strings.HasPrefix(link, "http://") {
		return link
	}
	return ""
}
