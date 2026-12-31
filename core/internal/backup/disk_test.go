package backup

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"
)

func TestCleanUpRemovesOnlyCopiesThatStayedBehind(t *testing.T) {
	dir, elsewhere := t.TempDir(), t.TempDir()
	put(t, elsewhere, "mine", "not of Atrium")
	put(t, dir, "atrium.db", "messages")
	put(t, dir, "other/backup-tmp-1/atrium.db", "deeper")
	put(t, dir, "backup-tmp-file", "a file")
	if n, err := CleanUp(t.Context(), dir); n != 0 || err != nil {
		t.Fatal(n, err)
	}
	if _, err := os.Stat(filepath.Join(dir, lockName)); err == nil {
		t.Error("there was nothing to remove, but it left a lock")
	}
	put(t, dir, "backup-tmp-1/bridges/whatsapp.db", "session")
	put(t, dir, "backup-tmp-2/atrium.db", "messages")
	link := filepath.Join(dir, "backup-tmp-link")
	linked := os.Symlink(elsewhere, link) == nil // Windows only lets some people make one
	if linked {
		if err := os.Symlink(elsewhere, filepath.Join(dir, "backup-tmp-1", "inside")); err != nil {
			t.Fatal(err)
		}
	}
	if n, err := CleanUp(t.Context(), dir); n != 2 || err != nil {
		t.Fatal(n, err)
	}
	for _, gone := range []string{"backup-tmp-1", "backup-tmp-2"} {
		if _, err := os.Lstat(filepath.Join(dir, gone)); !errors.Is(err, os.ErrNotExist) {
			t.Error(gone, err)
		}
	}
	if content(t, elsewhere, "mine") == "" || content(t, dir, "atrium.db") == "" || content(t, dir, "backup-tmp-file") == "" ||
		content(t, dir, "other/backup-tmp-1/atrium.db") == "" {
		t.Error("something else was emptied")
	}
	if _, err := os.Lstat(link); linked && err != nil {
		t.Error(err)
	}
}

// during runs while the copies are being made.
type during func(dir string) error

func (d during) Snapshot(_ context.Context, dir string) error { return d(dir) }

func TestCleanUpLeavesABackupThatIsBeingMade(t *testing.T) {
	dir := t.TempDir()
	looked := during(func(tmp string) error {
		if n, err := CleanUp(t.Context(), dir); n != 0 || err == nil {
			t.Error(n, err)
		}
		_, err := os.Stat(tmp)
		return err
	})
	// Two at the same time still work.
	second := during(func(string) error {
		return Write(t.Context(), &bytes.Buffer{}, dir, password, Info{}, files{"atrium.db": "x"})
	})
	if err := Write(t.Context(), &bytes.Buffer{}, dir, password, Info{}, files{"atrium.db": "x"}, looked, second); err != nil {
		t.Fatal(err)
	}
	put(t, dir, "backup-tmp-1/atrium.db", "left behind")
	if n, err := CleanUp(t.Context(), dir); n != 1 || err != nil {
		t.Error("the lock was not let go:", n, err)
	}
}

func TestReadyOnlyWhenAllIsOnTheDisk(t *testing.T) {
	raw := make1(t, true)
	was := syncDisk
	t.Cleanup(func() { syncDisk = was })
	dir := t.TempDir()
	pending := filepath.Join(dir, pendingDir)
	var synced []string
	syncDisk = func(f *os.File) error {
		name, _ := filepath.Rel(dir, f.Name())
		if _, err := os.Stat(filepath.Join(pending, readyName)); err == nil && !slices.Contains(synced, "ready") {
			synced = append(synced, "ready")
		}
		synced = append(synced, filepath.ToSlash(name))
		return was(f)
	}
	if _, err := Stage(t.Context(), bytes.NewReader(raw), dir, password, nil); err != nil {
		t.Fatal(err)
	}
	mark := slices.Index(synced, "ready")
	want := []string{"atrium.db", "bridges/whatsapp.db", "bridges/telegram-app.json", "kept-key.json", mediaName}
	if runtime.GOOS != "windows" {
		want = append(want, "", "bridges", "media", "media/ab")
	}
	for _, name := range want {
		name = filepath.ToSlash(filepath.Join(pendingDir, name))
		if at := slices.Index(synced, name); at < 0 || at > mark {
			t.Errorf("%s was not on the disk before the mark: %v", name, synced)
		}
	}
	if !slices.Contains(synced, pendingDir+"/"+readyName) {
		t.Error("the mark was not synced", synced)
	}

	broken := errors.New("the disk is broken")
	syncDisk = func(*os.File) error { return broken }
	if _, err := Stage(t.Context(), bytes.NewReader(raw), dir, password, nil); err == nil {
		t.Error("a backup that is not on the disk was taken")
	}
	if applied, err := ApplyPending(dir, time.Now()); applied || err != nil {
		t.Error(applied, err)
	}
}
