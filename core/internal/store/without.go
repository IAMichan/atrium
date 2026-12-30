package store

import (
	"context"
	"slices"
	"strings"
)

type withoutKey struct{}

// Without leaves the chats of these accounts out of what is found or learned from all chats together:
// search, and how the person writes. Everything else is checked by the API (api/limits.go).
func Without(ctx context.Context, accountIDs []string) context.Context {
	if len(accountIDs) == 0 {
		return ctx
	}
	return context.WithValue(ctx, withoutKey{}, slices.Clone(accountIDs))
}

func leftOut(ctx context.Context, accountID string) bool {
	list, _ := ctx.Value(withoutKey{}).([]string)
	return slices.Contains(list, accountID)
}

// withoutSQL is the same as a condition on a column. It is always true without a limit.
func withoutSQL(ctx context.Context, column string) string {
	list, _ := ctx.Value(withoutKey{}).([]string)
	if len(list) == 0 {
		return "1"
	}
	quoted := make([]string, len(list))
	for i, id := range list {
		quoted[i] = "'" + strings.ReplaceAll(id, "'", "''") + "'"
	}
	return column + " NOT IN (" + strings.Join(quoted, ", ") + ")"
}
