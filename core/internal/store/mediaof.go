package store

import (
	"context"
	"errors"
)

// mediaPlaces find the accounts that show the file ?1, the quick ones first. Together they look in the
// same places as shownMedia. A story cover is found by its address, which is in the attachments too.
var mediaPlaces = []string{
	`SELECT id FROM accounts WHERE avatar = ?1`,
	`SELECT account_id FROM chats WHERE avatar = ?1`,
	`SELECT account_id FROM identities WHERE avatar = ?1`,
	`SELECT i.account_id FROM contacts c JOIN identities i ON i.contact_id = c.id WHERE c.avatar = ?1`,
	`SELECT c.account_id FROM messages m JOIN chats c ON c.id = m.chat_id
		WHERE m.` + hasFiles + ` AND instr(m.attachments, ?1) > 0 ORDER BY m.ts DESC`,
	`SELECT c.account_id FROM deleted_messages d JOIN messages m ON m.id = d.message_id JOIN chats c ON c.id = m.chat_id
		WHERE instr(d.media, ?1) > 0`,
	`SELECT c.account_id FROM reactions r JOIN chats c ON c.id = r.chat_id WHERE instr(r.key, 'emoji:' || ?1 || ':') = 1`,
	// Pictures of links and of senders. This one reads every message, so it comes last.
	`SELECT c.account_id FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.extra <> '' AND instr(m.extra, ?1) > 0`,
}

// MediaOnlyOn says whether a stored file only shows on these accounts. The same file can be in chats of
// several accounts, because its id is made of what is in it. One that shows nowhere is on none of them.
func (s *Store) MediaOnlyOn(ctx context.Context, id string, accounts map[string]bool) (bool, error) {
	found := false
	for _, q := range mediaPlaces {
		on, elsewhere, err := s.mediaIn(ctx, q, id, accounts)
		if err != nil || elsewhere {
			return false, err
		}
		found = found || on
	}
	return found, nil
}

func (s *Store) mediaIn(ctx context.Context, query, id string, accounts map[string]bool) (on, elsewhere bool, err error) {
	rows, err := s.r.QueryContext(ctx, query, id)
	if err != nil {
		return false, false, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var account string
		if err = rows.Scan(&account); err != nil {
			return false, false, err
		}
		if !accounts[account] {
			return on, true, nil
		}
		on = true
	}
	return on, false, rows.Err()
}
