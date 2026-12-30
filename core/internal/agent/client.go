package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sync/errgroup"
)

// client talks to the agent routes of the running Atrium. It holds no state and no secrets: it
// reads the access file for every call, so it keeps working when Atrium restarts.
type client struct {
	dir string
	// patient keeps waiting for the person instead of handing back a request to check later.
	patient bool
	// inCore is set when the core runs a tool itself. It then leaves the files on this computer alone.
	inCore bool
}

var errNotRunning = errors.New("Atrium is not running, or access for AI agents is off. Ask the user to open Atrium and turn on \"Let AI agents use Atrium\" in Settings, AI and speech") //nolint:revive // a sentence for people

// Reuse local connections, never the access file or the answers. A nil Proxy keeps requests
// on this computer even when the environment has a proxy.
var localHTTP = &http.Client{Transport: &http.Transport{
	MaxIdleConns: 16, MaxIdleConnsPerHost: 8, IdleConnTimeout: 30 * time.Second,
}}

// access reads where Atrium is, and what agents may do.
func (c *client) access() (accessData, error) {
	var access accessData
	raw, err := os.ReadFile(filepath.Join(c.dir, accessFile))
	if err != nil || json.Unmarshal(raw, &access) != nil {
		return accessData{}, errNotRunning
	}
	if !access.Level.Valid() {
		access.Level = LevelAccounts
	}
	return access, nil
}

// send does one request. The caller closes the body.
func (c *client) send(ctx context.Context, method, path string, body io.Reader, size int64) (*http.Response, error) {
	access, err := c.access()
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, access.URL+"/v1/agent"+path, body)
	if err != nil {
		return nil, err
	}
	if size >= 0 {
		req.ContentLength = size
	}
	req.Header.Set("Authorization", "Bearer "+access.Token)
	res, err := localHTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, errors.New("Atrium did not answer in time. Check what happened before you try again") //nolint:revive,staticcheck // a sentence for people
		}
		return nil, errNotRunning
	}
	if res.StatusCode < 400 {
		return res, nil
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusUnauthorized {
		return nil, errNotRunning
	}
	var failure struct {
		Error struct{ Message string }
	}
	if json.NewDecoder(res.Body).Decode(&failure) != nil || failure.Error.Message == "" {
		return nil, fmt.Errorf("Atrium gave an unreadable answer (%d)", res.StatusCode) //nolint:revive,staticcheck // a sentence for people
	}
	return nil, errors.New(failure.Error.Message)
}

// A read is one independent part of an answer. Each destination belongs to just one request.
type read struct {
	route string
	dest  any
}

const readsAtOnce = 4

// readAll is for plain JSON GETs. Stop the others if the answer cannot be completed.
func (c *client) readAll(ctx context.Context, parts ...read) error {
	if len(parts) == 1 {
		return c.getJSON(ctx, parts[0])
	}
	g, batch := errgroup.WithContext(ctx)
	g.SetLimit(readsAtOnce)
	for _, part := range parts {
		if batch.Err() != nil {
			break
		}
		g.Go(func() error { return c.getJSON(batch, part) })
	}
	if err := g.Wait(); err != nil {
		return err
	}
	return ctx.Err()
}

func (c *client) getJSON(ctx context.Context, part read) error {
	res, err := c.send(ctx, "GET", part.route, nil, -1)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	return decodeJSON(res.Body, part.dest)
}

// call sends JSON and reads JSON. When the person has to agree first, it gives what came of that.
func (c *client) call(ctx context.Context, method, path string, body any) (any, error) {
	var payload bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&payload).Encode(body); err != nil {
			return nil, err
		}
	}
	res, err := c.send(ctx, method, path, &payload, int64(payload.Len()))
	if err != nil {
		return nil, err
	}
	return c.read(ctx, res)
}

func (c *client) read(ctx context.Context, res *http.Response) (any, error) {
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusNoContent {
		return map[string]any{"ok": true}, nil
	}
	if res.StatusCode == http.StatusAccepted {
		var asked Request
		if err := json.NewDecoder(res.Body).Decode(&asked); err != nil {
			return nil, err
		}
		return c.outcome(ctx, asked)
	}
	return decodeAny(res.Body)
}

func decodeAny(r io.Reader) (out any, err error) {
	err = decodeJSON(r, &out)
	return out, err
}

func decodeJSON(r io.Reader, dest any) error {
	d := json.NewDecoder(r)
	d.UseNumber() // times are too long for a float in the output
	if err := d.Decode(dest); err != nil {
		return errors.New("Atrium gave an unreadable answer") //nolint:revive,staticcheck // a sentence for people
	}
	return nil
}

// outcome turns the state of an action that needed a yes into a result.
func (c *client) outcome(ctx context.Context, r Request) (any, error) {
	for c.patient && r.open() {
		res, err := c.send(ctx, "GET", "/requests/"+url.PathEscape(r.ID), nil, -1)
		if err != nil {
			return nil, err
		}
		err = json.NewDecoder(res.Body).Decode(&r)
		_ = res.Body.Close()
		if err != nil {
			return nil, err
		}
	}
	switch r.Status {
	case StatusDone:
		if len(r.Result) == 0 {
			return map[string]any{"ok": true}, nil
		}
		return decodeAny(bytes.NewReader(r.Result))
	case StatusFailed:
		return nil, errors.New(r.Error)
	case StatusDeclined:
		return nil, errors.New("the user said no to this in Atrium. Do not try it again unless they ask for it")
	case StatusExpired:
		return nil, errors.New("the user did not answer in Atrium in time, so nothing was done")
	}
	return map[string]any{
		"request_id": r.ID, "status": r.Status,
		"note": "Not done yet: Atrium asks the user to approve this. Follow it with check_request, and do not call this tool again for the same thing.",
	}, nil
}

// settle waits a moment for a message that is on its way, so the result says whether it was sent.
func (c *client) settle(ctx context.Context, out any, err error) (any, error) {
	// Check sooner for a fast delivery, then twice a second as before, for six seconds in all.
	for attempt := 0; ; attempt++ {
		m, ok := out.(map[string]any)
		if err != nil || !ok || m["client_txn_id"] == nil && m["sender"] == nil {
			return out, err
		}
		if m["status"] == "failed" {
			why, _ := m["error"].(string)
			return nil, fmt.Errorf("the message was not sent. %s", why)
		}
		if m["status"] != "pending" || attempt == 15 {
			return out, nil
		}
		delay := 500 * time.Millisecond
		if attempt < 4 {
			delay = time.Duration(attempt+1) * 50 * time.Millisecond
		}
		select {
		case <-ctx.Done():
			return out, nil
		case <-time.After(delay):
		}
		id, _ := m["id"].(string)
		if now, again := c.call(ctx, "GET", "/messages/"+url.PathEscape(id), nil); again == nil {
			out = now
		}
	}
}
