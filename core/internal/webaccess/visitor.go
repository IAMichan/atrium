package webaccess

import "context"

type visitorKey struct{}

// WithVisitor remembers which browser the requests under ctx come from.
func WithVisitor(ctx context.Context, session string) context.Context {
	return context.WithValue(ctx, visitorKey{}, session)
}

// Visitor is the sign-in of the browser that a request came from, as the sync server knows it.
// It is empty for a request of this computer itself, and with a server that is too old to say it.
func Visitor(ctx context.Context) string {
	session, _ := ctx.Value(visitorKey{}).(string)
	return session
}

type computerKey struct{}

// WithComputer remembers that those requests come from the app on another computer, and not from a browser.
func WithComputer(ctx context.Context) context.Context {
	return context.WithValue(ctx, computerKey{}, true)
}

// FromComputer is false for a browser, and also with a sync server that is too old to say it.
func FromComputer(ctx context.Context) bool {
	yes, _ := ctx.Value(computerKey{}).(bool)
	return yes
}
