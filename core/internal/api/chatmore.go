package api

import (
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/IAMichan/atrium/core/internal/model"
)

// This file has pinned messages, events in a chat, tags and permissions of a group, the groups in
// common with somebody and the privacy settings of an account.

// pinTimes is how long a message can stay pinned, in seconds: a day, a week or 30 days.
var pinTimes = []int64{24 * 3600, 7 * 24 * 3600, 30 * 24 * 3600}

func (s *Server) pins(_ http.ResponseWriter, r *http.Request) (any, error) {
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	msgs, err := s.Store.Pins(r.Context(), chat.ID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"messages": msgs}, nil
}

func (s *Server) pin(w http.ResponseWriter, r *http.Request) (any, error) {
	in := struct {
		Seconds int64 `json:"seconds"`
	}{Seconds: pinTimes[1]}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	if !slices.Contains(pinTimes, in.Seconds) {
		return nil, badRequest("A message can stay pinned for a day, a week or 30 days")
	}
	return nil, s.setPin(r, time.Duration(in.Seconds)*time.Second)
}

func (s *Server) unpin(_ http.ResponseWriter, r *http.Request) (any, error) {
	return nil, s.setPin(r, 0)
}

func (s *Server) setPin(r *http.Request, stay time.Duration) error {
	msg, err := s.Store.GetMessage(r.Context(), r.PathValue("id"))
	if err != nil {
		return err
	}
	chat, err := s.Store.GetChat(r.Context(), msg.ChatID)
	if err != nil {
		return err
	}
	if !chat.Capabilities.Pin {
		return badRequest("This is not possible on this network")
	}
	if stay > 0 && (msg.Deleted || msg.Kind == "notice" || msg.Kind == model.KindCall || msg.Status == model.StatusFailed || msg.Status == model.StatusPending) {
		return badRequest("This message cannot be pinned")
	}
	return s.Backend.PinMessage(r.Context(), chat, msg, stay)
}

// --- events ------------------------------------------------------------------

func (s *Server) sendEvent(w http.ResponseWriter, r *http.Request) (any, error) {
	var in model.ChatEvent
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	in, err := checkedEvent(in)
	if err != nil {
		return nil, err
	}
	return s.chatAction(r, func(c *model.Chat) bool { return c.Capabilities.Events && !c.ReadOnly },
		func(c *model.Chat) error { return s.Backend.SendEvent(r.Context(), c, in) })
}

// maxEventStay is how long an event can last.
const maxEventStay = 366 * 24 * time.Hour

func checkedEvent(e model.ChatEvent) (model.ChatEvent, error) {
	e.Name, e.Notes, e.Place, e.Link = strings.TrimSpace(e.Name), strings.TrimSpace(e.Notes), strings.TrimSpace(e.Place), strings.TrimSpace(e.Link)
	e.Canceled = false
	switch u, err := url.Parse(e.Link); {
	case e.Name == "" || utf8.RuneCountInString(e.Name) > 100:
		return e, badRequest("Give the event a name of at most 100 characters")
	case utf8.RuneCountInString(e.Notes) > 2048 || utf8.RuneCountInString(e.Place) > 200:
		return e, badRequest("The description or the place is too long")
	case e.Link != "" && (err != nil || u.Host == "" || u.Scheme != "https" && u.Scheme != "http" || len(e.Link) > 500):
		return e, badRequest("The link must be a web address")
	case e.Start < time.Now().UnixMilli():
		return e, badRequest("Choose a time in the future")
	case e.End != 0 && (e.End <= e.Start || e.End-e.Start > maxEventStay.Milliseconds()):
		return e, badRequest("The end must be after the start")
	}
	return e, nil
}

// --- groups ------------------------------------------------------------------

func canPermit(c *model.Chat) bool { return c.Capabilities.Permissions }

func (s *Server) permissions(_ http.ResponseWriter, r *http.Request) (any, error) {
	chat, err := s.chat(r)
	if err != nil {
		return nil, err
	}
	if !canPermit(chat) {
		return nil, badRequest("This is not possible on this network")
	}
	return s.Backend.Permissions(r.Context(), chat)
}

func (s *Server) setPermissions(w http.ResponseWriter, r *http.Request) (any, error) {
	var in model.GroupPermissionsPatch
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	return s.chatAction(r, canPermit, func(c *model.Chat) error { return s.Backend.SetPermissions(r.Context(), c, in) })
}

// maxTag is how long the tag of a member can be, the same as in WhatsApp.
const maxTag = 30

func (s *Server) setTag(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Tag string `json:"tag"`
	}
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	in.Tag = strings.Join(strings.Fields(in.Tag), " ")
	if utf8.RuneCountInString(in.Tag) > maxTag {
		return nil, badRequest("A tag can be at most 30 characters")
	}
	return s.chatAction(r, func(c *model.Chat) bool { return c.Capabilities.MemberTag },
		func(c *model.Chat) error { return s.Backend.SetMemberTag(r.Context(), c, in.Tag) })
}

// contactGroups lists the groups that the user and a contact are both in.
func (s *Server) contactGroups(_ http.ResponseWriter, r *http.Request) (any, error) {
	contact, err := s.Store.GetContact(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	return s.Backend.GroupsWith(r.Context(), contact.Identities)
}

// --- privacy settings of an account ---------------------------------------------

func (s *Server) privacy(_ http.ResponseWriter, r *http.Request) (any, error) {
	acc, err := s.Store.GetAccount(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	return s.Backend.Privacy(r.Context(), acc.ID)
}

// privacyTimers are the times that a network can use for new chats, in seconds.
var privacyTimers = map[string][]int64{
	"whatsapp": {0, 24 * 3600, 7 * 24 * 3600, 90 * 24 * 3600},
	"telegram": {0, 24 * 3600, 7 * 24 * 3600, 31 * 24 * 3600},
}

func (s *Server) setPrivacy(w http.ResponseWriter, r *http.Request) (any, error) {
	var in model.PrivacyPatch
	if err := decode(w, r, &in); err != nil {
		return nil, err
	}
	acc, err := s.Store.GetAccount(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	if in.Timer != nil && !slices.Contains(privacyTimers[acc.Network], *in.Timer) {
		return nil, badRequest("Messages in new chats cannot disappear after this time")
	}
	people := []string{model.SeenByAll, model.SeenByContacts, model.SeenByNobody}
	online, calls := []string{model.SeenByAll, model.SeenLikeLast}, []string{model.SeenByAll, model.SeenByContacts}
	var more []string // for what only Telegram has
	if acc.Network == "telegram" {
		online, calls, more = nil, people, people
		if in.ReadReceipts != nil {
			return nil, badRequest("This network does not have this setting")
		}
	}
	for _, choice := range []struct {
		to  *string
		can []string
	}{
		{in.LastSeen, people}, {in.Photo, people}, {in.About, people}, {in.Groups, people},
		{in.Online, online}, {in.Calls, calls}, {in.Phone, more}, {in.Forwards, more},
	} {
		if choice.to != nil && !slices.Contains(choice.can, *choice.to) {
			return nil, badRequest("This choice does not exist for this setting")
		}
	}
	if err = s.Backend.SetPrivacy(r.Context(), acc.ID, in); err != nil {
		return nil, err
	}
	return s.Backend.Privacy(r.Context(), acc.ID)
}
