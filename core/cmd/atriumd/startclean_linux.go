package main

import (
	"errors"
	"os"
	"strconv"
	"syscall"
)

// startClean becomes another program that gets none of the open files of the one that started
// this, except its input and output. Node cannot do that: Chromium leaves its files open for a
// program that Node starts. An AppImage that restarted for an update so held on to the files of
// all versions before it, and Linux kept those mounted.
func startClean(args []string) error {
	if len(args) == 0 {
		return errors.New("name the program to start")
	}
	open, err := os.ReadDir("/proc/self/fd")
	if err != nil {
		return err
	}
	for _, file := range open {
		if fd, err := strconv.Atoi(file.Name()); err == nil && fd > 2 {
			syscall.CloseOnExec(fd)
		}
	}
	return syscall.Exec(args[0], args, os.Environ())
}
