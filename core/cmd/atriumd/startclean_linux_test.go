package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestStartCleanLeavesOpenFilesBehind(t *testing.T) {
	if os.Getenv("ATRIUM_TEST_START_CLEAN") != "" {
		t.Fatal(startClean([]string{"/bin/sh", "-c", "echo started; ls -l /proc/self/fd"}))
	}
	path := filepath.Join(t.TempDir(), "of-the-old-version")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	cmd := exec.Command(os.Args[0], "-test.run=^TestStartCleanLeavesOpenFilesBehind$")
	cmd.Env = append(os.Environ(), "ATRIUM_TEST_START_CLEAN=1")
	cmd.ExtraFiles = []*os.File{file}
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	if !strings.HasPrefix(string(out), "started\n") {
		t.Fatalf("the program did not start with its output: %s", out)
	}
	if strings.Contains(string(out), path) {
		t.Fatalf("the program still has the file: %s", out)
	}
}
