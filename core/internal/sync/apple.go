package sync

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"github.com/IAMichan/atrium/core/internal/sync/proto"
)

// SendApple gives the sync server a sealed notification for the app on an iPhone or iPad, which passes
// it on to Apple. The status is that of an HTTP answer: 404 is that the app is no longer there.
func (e *Engine) SendApple(ctx context.Context, id string, m proto.AppleMessage) (int, error) {
	login := e.WebLogin()
	if login == nil {
		return 0, errors.New("not signed in")
	}
	err := newServer(login.Server, login.Token).do(ctx, "POST", "/v1/apple/"+url.PathEscape(id), m, nil)
	var no *APIError
	switch {
	case err == nil:
		return http.StatusOK, nil
	case errors.As(err, &no):
		return no.Status, nil
	}
	return 0, err
}
