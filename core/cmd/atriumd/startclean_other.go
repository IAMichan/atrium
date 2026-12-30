//go:build !linux

package main

import "errors"

func startClean([]string) error { return errors.New("only for Linux") }
