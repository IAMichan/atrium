package store

import (
	"context"
	"database/sql"
)

// notLocked keeps the chats that the user locked out of what is shown of all chats together.
const notLocked = "c.id NOT IN (SELECT chat_id FROM locked_chats)"

// lockChats locks or opens chats, inside the transaction or connection of the patch.
func lockChats(ctx context.Context, db interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}, locked bool, ids ...string) error {
	query := `DELETE FROM locked_chats WHERE chat_id = ?`
	if locked {
		query = `INSERT OR IGNORE INTO locked_chats (chat_id) SELECT id FROM chats WHERE id = ?`
	}
	for _, id := range ids {
		if _, err := db.ExecContext(ctx, query, id); err != nil {
			return err
		}
	}
	return nil
}
