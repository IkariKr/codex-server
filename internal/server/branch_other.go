//go:build !windows

package server

import "os/exec"

func configureGit(*exec.Cmd) {}
