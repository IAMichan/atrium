package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"unicode"
)

// What an agent sends is read more than once: for the checks, for the question to the person and by the
// route. A name that is there twice could mean something else each time, so it is refused before that.

// fileRoutes take a file from an agent as it is.
var fileRoutes = map[string]bool{
	"POST /v1/agent/files":            true,
	"POST /v1/agent/background":       true,
	"PUT /v1/agent/chats/{id}/avatar": true,
}

// clearBodies refuses JSON that can be read in two ways. The rest that is wrong is up to the routes.
func clearBodies(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, pattern := mux.Handler(r); r.Body == nil || pattern == "/" || fileRoutes[pattern] {
			mux.ServeHTTP(w, r)
			return
		}
		// No route takes more than this. What is larger goes on whole, for the error of the route.
		body, err := io.ReadAll(io.LimitReader(r.Body, maxMailBody+1))
		if err != nil {
			writeError(w, http.StatusBadRequest, "bad_request", "The request could not be read")
			return
		}
		if len(body) <= maxMailBody && saysTwice(body) {
			writeError(w, http.StatusBadRequest, "bad_request", "Give every field once")
			return
		}
		r.Body = struct {
			io.Reader
			io.Closer
		}{io.MultiReader(bytes.NewReader(body), r.Body), r.Body}
		mux.ServeHTTP(w, r)
	})
}

// saysTwice says whether an object in JSON has the same name twice, at any depth. Capitals make no
// difference, as they do not for encoding/json.
func saysTwice(body []byte) bool {
	if !json.Valid(body) {
		return false // no route takes it
	}
	type object struct {
		names map[string]bool // nil for a list
		value bool            // a value comes now, and not a name
	}
	var in []object
	d := json.NewDecoder(bytes.NewReader(body))
	d.UseNumber()
	for {
		t, err := d.Token()
		if err != nil {
			return false
		}
		if t == json.Delim('}') || t == json.Delim(']') {
			in = in[:len(in)-1]
			continue
		}
		if n := len(in) - 1; n >= 0 && in[n].names != nil {
			if in[n].value = !in[n].value; in[n].value {
				name := folded(t.(string))
				if in[n].names[name] {
					return true
				}
				in[n].names[name] = true
				continue
			}
		}
		switch t {
		case json.Delim('{'):
			in = append(in, object{names: map[string]bool{}})
		case json.Delim('['):
			in = append(in, object{})
		}
	}
}

// folded is the same for names that strings.EqualFold calls equal.
func folded(name string) string {
	return strings.Map(func(r rune) rune {
		all := []rune{r}
		for f := unicode.SimpleFold(r); f != r; f = unicode.SimpleFold(f) {
			all = append(all, f)
		}
		return slices.Min(all)
	}, name)
}
