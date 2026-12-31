package agent

import "os"

// markFromInternet tells Windows that a file came from somebody else, as a browser does: it warns before a
// program in it starts, and Office opens it without macros. Not every disk can keep this, so it never fails.
func markFromInternet(path string) {
	_ = os.WriteFile(path+":Zone.Identifier", []byte("[ZoneTransfer]\r\nZoneId=3\r\n"), 0o600)
}
