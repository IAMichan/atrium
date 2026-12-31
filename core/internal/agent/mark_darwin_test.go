package agent

import (
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func TestASavedFileIsFromTheInternet(t *testing.T) {
	base := downloads(t)
	if _, err := save(strings.NewReader("x"), "", "a.txt"); err != nil {
		t.Fatal(err)
	}
	mark := make([]byte, 200)
	n, err := unix.Getxattr(filepath.Join(base, "a.txt"), "com.apple.quarantine", mark)
	if err != nil || !strings.HasPrefix(string(mark[:n]), "0081;") {
		t.Errorf("%q %v", mark[:max(n, 0)], err)
	}
	markFromInternet(filepath.Join(base, "gone", "b.txt")) // and does not stop when that cannot be
}
