package agent

import (
	"fmt"
	"time"

	"golang.org/x/sys/unix"
)

// markFromInternet tells macOS that a file came from somebody else, as a browser does: it asks before the
// first start. Not every disk can keep this, so it never fails.
func markFromInternet(path string) {
	_ = unix.Setxattr(path, "com.apple.quarantine", fmt.Appendf(nil, "0081;%x;Atrium;", time.Now().Unix()), 0)
}
