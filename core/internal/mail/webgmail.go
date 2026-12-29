package mail

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"time"
)

// The archive of Gmail on the web. Its page has no counts and no folders inside others, and it shows a
// list one page at a time. So All mail and the trash are read in parts, a few pages with a rest in
// between, and after that only their top is looked at.

const (
	gmailAll   = "All mail" // everything except junk and trash; the app knows these names
	gmailTrash = "Trash"
	gmailPart  = 500       // lines in one go
	gmailLook  = time.Hour // between two looks at the top
)

// gmailFolders have no name, because that would be a word to find every mail with.
func gmailFolders() []WebFolder {
	return []WebFolder{{Key: gmailAll}, {Key: gmailTrash, Role: RoleTrash}}
}

// gmailStep is archiveStep for Gmail.
func (s *Service) gmailStep(ctx context.Context, mailboxID string, at *archiveState) (bool, error) {
	if time.Now().Before(at.look) {
		did, err := s.readGmail(ctx, mailboxID)
		if did {
			at.rest = time.Now().Add(archiveRest) // Google may not like a page that never stops
		}
		return did, err
	}
	if err := s.PutWebFolders(ctx, mailboxID, gmailFolders()); err != nil {
		return false, err
	}
	at.look = time.Now().Add(gmailLook) // also when a top does not work now: the rest still has to be read
	for _, path := range []string{gmailAll, gmailTrash} {
		var before int
		if err := s.db.r.QueryRowContext(ctx, `SELECT read_total FROM web_folders WHERE mailbox_id = ? AND path = ?`, mailboxID, path).Scan(&before); err != nil {
			return false, err
		}
		if before == -2 {
			continue // all of it comes next
		}
		if err := s.readTop(ctx, mailboxID, path, false); err != nil {
			return false, err
		}
	}
	return true, nil
}

// readGmail reads the next part of All mail or the trash. False when all of it is here.
func (s *Service) readGmail(ctx context.Context, mailboxID string) (bool, error) {
	var path string
	var page int
	err := s.db.r.QueryRowContext(ctx, `SELECT path, page FROM web_folders WHERE mailbox_id = ? AND tries < ? AND (page > 0 OR read_total = -2 OR whole_at < ?)
		ORDER BY read_total != -2, away, path LIMIT 1`, mailboxID, archiveTries, time.Now().Add(-archiveAnew).UnixMilli()).Scan(&path, &page)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	page = max(page, 1)
	raw, err := s.jobs.Run(ctx, Job{MailboxID: mailboxID, Action: JobList, Path: path, Page: page, Limit: gmailPart, Quiet: true})
	var got struct {
		Messages []WebRow `json:"messages"`
		Complete bool     `json:"complete"`
		Next     int      `json:"next"` // the page to go on with
	}
	if err == nil {
		err = json.Unmarshal(raw, &got)
	}
	if err == nil && !got.Complete && got.Next <= page {
		err = errors.New("the page of Gmail did not get any further")
	}
	if err != nil {
		_, _ = s.db.w.ExecContext(ctx, `UPDATE web_folders SET tries = tries + 1 WHERE mailbox_id = ? AND path = ?`, mailboxID, path)
		return false, err
	}
	if got.Complete {
		got.Next = 0
	}
	return true, s.putGmailPart(ctx, mailboxID, path, page, got.Next, got.Messages)
}

// putGmailPart takes over the pages of a list from one on. next is the page after them, or 0 when
// there are no more.
func (s *Service) putGmailPart(ctx context.Context, mailboxID, path string, page, next int, rows []WebRow) error {
	return s.db.tx(ctx, func(tx *sql.Tx) error {
		keys, oldest, err := putLines(ctx, tx, mailboxID, path, rows)
		if err != nil {
			return err
		}
		var known int
		if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM web_lines WHERE mailbox_id = ? AND path = ?`, mailboxID, path).Scan(&known); err != nil {
			return err
		}
		if page == 1 && next == 0 && path != gmailTrash && len(keys)*2 < known {
			// All mail does not get that much smaller at once: the page was not done.
			_, err = tx.ExecContext(ctx, `UPDATE web_folders SET tries = tries + 1 WHERE mailbox_id = ? AND path = ?`, mailboxID, path)
			return err
		}
		// What should be between these lines, above the first or below the last page and is not was moved
		// or removed. Only when the page has them in order, or the times say nothing.
		inOrder := !slices.ContainsFunc(rows, func(m WebRow) bool { return m.Date <= 0 }) &&
			slices.IsSortedFunc(rows, func(a, b WebRow) int { return int((b.Date - a.Date) / time.Minute.Milliseconds()) })
		if inOrder && (len(rows) > 0 || page == 1) {
			var newest int64
			if len(rows) > 0 {
				newest = rows[0].Date
			}
			if _, err = tx.ExecContext(ctx, `DELETE FROM web_lines WHERE mailbox_id = ? AND path = ? AND (? OR date > ?) AND (? OR date < ?) AND key NOT IN (SELECT value FROM json_each(?))`,
				mailboxID, path, next == 0, oldest, page == 1, newest, asJSON(keys)); err != nil {
				return err
			}
		}
		if next > 0 && oldest > 0 {
			var newer int
			if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM web_lines WHERE mailbox_id = ? AND path = ? AND date >= ?`, mailboxID, path, oldest).Scan(&newer); err != nil {
				return err
			}
			if newer >= archiveLines {
				next = 0
			}
		}
		if next > 0 {
			_, err = tx.ExecContext(ctx, `UPDATE web_folders SET page = ?, tries = 0 WHERE mailbox_id = ? AND path = ?`, next, mailboxID, path)
			return err
		}
		now := time.Now().UnixMilli()
		_, err = tx.ExecContext(ctx, `UPDATE web_folders SET page = 0, tries = 0, read_total = total, read_at = ?, whole_at = ? WHERE mailbox_id = ? AND path = ?`, now, now, mailboxID, path)
		return err
	})
}

// movedInGmail keeps a mail that was archived or thrown away in what a search goes through. The page
// is only looked at again later.
func (s *Service) movedInGmail(ctx context.Context, mailboxID, key, action string) error {
	path := gmailAll
	if action == JobTrash {
		path = gmailTrash
	}
	return s.db.tx(ctx, func(tx *sql.Tx) error {
		var from Address
		var files, starred bool
		m := WebRow{Key: key, Files: &files, Starred: &starred}
		err := tx.QueryRowContext(ctx, `SELECT from_name, from_email, subject, snippet, date, unread, files, starred FROM (
			SELECT 0 AS o, from_name, from_email, subject, snippet, date, unread, files, starred FROM web_messages WHERE mailbox_id = ?1 AND key = ?2
			UNION ALL SELECT 1, from_name, from_email, subject, snippet, date, unread, files, starred FROM web_lines WHERE mailbox_id = ?1 AND key = ?2)
			WHERE EXISTS (SELECT 1 FROM web_folders WHERE mailbox_id = ?1 AND path = ?3) ORDER BY o LIMIT 1`, mailboxID, key, path).
			Scan(&from.Name, &from.Email, &m.Subject, &m.Snippet, &m.Date, &m.Unread, &files, &starred)
		known := err == nil
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if _, err = tx.ExecContext(ctx, `DELETE FROM web_lines WHERE mailbox_id = ? AND key = ?`, mailboxID, key); err != nil || !known {
			return err
		}
		if m.From = from.Name; from.Email != "" {
			m.From += " <" + from.Email + ">"
		}
		_, _, err = putLines(ctx, tx, mailboxID, path, []WebRow{m})
		return err
	})
}
