package agent

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestASavedFileIsFromTheInternet(t *testing.T) {
	base := downloads(t)
	if _, err := save(strings.NewReader("x"), "", "a.txt"); err != nil {
		t.Fatal(err)
	}
	mark, err := os.ReadFile(filepath.Join(base, "a.txt:Zone.Identifier"))
	if err != nil || !strings.Contains(string(mark), "ZoneId=3") {
		t.Errorf("%q %v", mark, err)
	}
	markFromInternet(filepath.Join(base, "gone", "b.txt")) // and does not stop when that cannot be
}
