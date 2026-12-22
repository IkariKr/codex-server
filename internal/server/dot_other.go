//go:build !windows

package server

import (
	"errors"
	"io"
)

func startDot() (io.ReadWriteCloser, error) { return nil, errors.New("requires Windows") }
