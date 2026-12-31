package backup

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"

	_ "modernc.org/sqlite" // the lock
)

const (
	// tmpPrefix is where Write puts the copies, which are not encrypted.
	tmpPrefix = "backup-tmp-"
	lockName  = "backup.lock"
)

// CleanUp removes the copies that a backup left behind when the program stopped halfway. It returns
// how many there were. While another program makes a backup of this folder it removes nothing.
func CleanUp(ctx context.Context, dataDir string) (int, error) {
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		return 0, err
	}
	var left []string
	for _, e := range entries {
		// A link is not a folder here, so what it points to is never touched.
		if e.IsDir() && strings.HasPrefix(e.Name(), tmpPrefix) {
			left = append(left, filepath.Join(dataDir, e.Name()))
		}
	}
	if len(left) == 0 {
		return 0, nil
	}
	unlock, err := lock(ctx, dataDir, true)
	if err != nil {
		return 0, err
	}
	defer unlock()
	n := 0
	for _, dir := range left {
		if rerr := os.RemoveAll(dir); rerr != nil {
			err = errors.Join(err, rerr)
		} else {
			n++
		}
	}
	return n, err
}

// lock says that a backup is being made, or with alone set waits shortly for the ones that are and
// keeps new ones away. The operating system lets go of it when the program ends, however that happens.
func lock(ctx context.Context, dataDir string, alone bool) (func(), error) {
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(filepath.Join(dataDir, lockName))+"?_pragma=busy_timeout(2000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	take := []string{"BEGIN", "SELECT count(*) FROM sqlite_master"} // reading shares it
	if alone {
		take = []string{"BEGIN EXCLUSIVE"}
	}
	for _, q := range take {
		if _, err = db.ExecContext(ctx, q); err != nil {
			_ = db.Close()
			return nil, err
		}
	}
	return func() { _ = db.Close() }, nil
}

// syncDisk writes what the system still has in memory of an open file or folder to the disk. A
// variable, so tests can see it.
var syncDisk = func(f *os.File) error { return f.Sync() }

// writeSynced is os.WriteFile that survives a power cut, once its folder is synced too.
func writeSynced(name string, data []byte) error {
	f, err := os.OpenFile(name, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err == nil {
		err = syncDisk(f)
	}
	return errors.Join(err, f.Close())
}

// syncFolder does the same for the names in a folder. Windows cannot do that for a folder: NTFS keeps
// a journal of the names itself. Some network disks cannot either.
func syncFolder(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	d, err := os.Open(dir) // #nosec G304 -- in the data folder
	if err != nil {
		return err
	}
	if err = syncDisk(d); errors.Is(err, syscall.EINVAL) || errors.Is(err, errors.ErrUnsupported) {
		err = nil
	}
	return errors.Join(err, d.Close())
}

// syncFolders is syncFolder for a folder and all folders in it.
func syncFolders(root string) error {
	return filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return err
		}
		return syncFolder(p)
	})
}
