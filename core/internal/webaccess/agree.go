package webaccess

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"
)

const agreeWithin = 10 * time.Second

// Agree lets the other side leave out what the person does not want to see on this computer, and hears
// what it keeps off every phone and browser.
func (c *Client) Agree(ctx context.Context) error {
	l, err := c.link(ctx, false)
	if err != nil {
		return err
	}
	return c.agree(ctx, l)
}

func (c *Client) agree(ctx context.Context, l *link) error {
	// One at a time, so that the last choice is the one that stays.
	c.agreeing.Lock()
	defer c.agreeing.Unlock()
	ctx, stop := context.WithTimeout(ctx, agreeWithin)
	defer stop()
	status, raw, err := l.ask(ctx, http.MethodGet, "/v1/web", nil)
	if err != nil {
		return err
	}
	var there struct {
		Hidden struct {
			Can bool     `json:"can"`
			IDs []string `json:"ids"`
		} `json:"hidden"`
		Keeps *[]string `json:"keeps"`
	}
	if status != http.StatusOK || json.Unmarshal(raw, &there) != nil {
		return nil // an older one cannot do it
	}
	if f := c.Engine.Following(); there.Keeps != nil && f != nil && f.ID == l.host {
		changed, err := c.Engine.SetCloudKept(l.host, *there.Keeps)
		if err != nil {
			return err
		}
		if changed && c.Kept != nil {
			c.Kept()
		}
	}
	ids, _ := c.Engine.AppHidden()
	if slices.Sort(there.Hidden.IDs); !there.Hidden.Can || slices.Equal(ids, there.Hidden.IDs) {
		return nil
	}
	body, err := json.Marshal(map[string][]string{"ids": ids})
	if err != nil {
		return err
	}
	if status, _, err = l.ask(ctx, http.MethodPut, "/v1/web/hidden", body); err == nil && status >= 300 {
		err = fmt.Errorf("status %d", status)
	}
	return err
}

// ask is Forward for a small question of this computer itself, over a connection that is there already.
func (l *link) ask(ctx context.Context, method, path string, body []byte) (status int, answer []byte, err error) {
	raw, err := json.Marshal(request{Method: method, Path: path, ContentType: "application/json", Body: body != nil})
	if err != nil {
		return 0, nil, err
	}
	id, frames := l.begin()
	complete := false
	defer func() { l.end(id, complete) }()
	if err = l.send(kindRequest, id, raw); err != nil {
		return 0, nil, err
	}
	if body != nil {
		for piece := range slices.Chunk(body, pieceSize) {
			if err = l.send(kindData, id, piece); err != nil {
				return 0, nil, err
			}
		}
		if err = l.send(kindEnd, id, nil); err != nil {
			return 0, nil, err
		}
	}
	for {
		select {
		case f, ok := <-frames:
			switch {
			case !ok || f.kind == kindCancel:
				return 0, nil, ErrOffline
			case f.kind == kindResponse:
				var out response
				if json.Unmarshal(f.content, &out) != nil {
					return 0, nil, ErrOffline
				}
				status = out.Status
			case f.kind == kindData:
				if answer = append(answer, f.content...); len(answer) > window/2 {
					return 0, nil, fmt.Errorf("the answer to %s is too long", path)
				}
			case f.kind == kindEnd:
				complete = true
				return status, answer, nil
			}
		case <-ctx.Done():
			return 0, nil, ctx.Err()
		}
	}
}
