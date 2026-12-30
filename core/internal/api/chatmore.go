package api

import (
	"net/http"
	"slices"
	"time"

	"github.com/IAMichan/atrium/core/internal/model"
)

// This file has the messages that are pinned in a chat.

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
