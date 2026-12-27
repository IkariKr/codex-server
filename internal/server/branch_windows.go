package server

import (
	"os/exec"
	"syscall"
)

func configureGit(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }
