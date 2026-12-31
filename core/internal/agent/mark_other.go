//go:build !windows && !darwin

package agent

// markFromInternet does nothing here: only Windows and macOS keep this with a file.
func markFromInternet(string) {}
