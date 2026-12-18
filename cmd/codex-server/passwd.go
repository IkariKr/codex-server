package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"strings"

	"golang.org/x/term"

	"github.com/IkariKr/codex-server/internal/auth"
)

func runPasswd(args []string) error {
	fs := flag.NewFlagSet("passwd", flag.ContinueOnError)
	dataDir := fs.String("data-dir", defaultDataDir(), "Directory for auth.json")
	useStdin := fs.Bool("stdin", false, "Read password from standard input without prompt")
	if err := fs.Parse(args); err != nil {
		return err
	}

	var password string
	if *useStdin {
		reader := bufio.NewReader(os.Stdin)
		line, err := reader.ReadString('\n')
		if err != nil && line == "" {
			return err
		}
		password = strings.TrimRight(line, "\r\n")
	} else if fs.NArg() > 0 {
		fmt.Fprintln(os.Stderr, "warning: passing password as a CLI argument may expose it in process listings; prefer interactive prompt or --stdin")
		password = fs.Arg(0)
	} else if term.IsTerminal(int(os.Stdin.Fd())) {
		fmt.Print("Enter new password (min 8 characters): ")
		raw, err := term.ReadPassword(int(os.Stdin.Fd()))
		fmt.Println()
		if err != nil {
			return err
		}
		password = string(raw)
	} else {
		reader := bufio.NewReader(os.Stdin)
		line, err := reader.ReadString('\n')
		if err != nil && line == "" {
			return err
		}
		password = strings.TrimRight(line, "\r\n")
	}

	if err := auth.SetPassword(*dataDir, password); err != nil {
		return err
	}
	fmt.Printf("Password updated and prior sessions revoked in %s\n", *dataDir)
	return nil
}

func runSessions(args []string) error {
	if len(args) == 0 || args[0] != "revoke" {
		return fmt.Errorf("usage: codex-server sessions revoke [--data-dir DIR]")
	}
	fs := flag.NewFlagSet("sessions revoke", flag.ContinueOnError)
	dataDir := fs.String("data-dir", defaultDataDir(), "Directory for sessions.json")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q; usage: codex-server sessions revoke [--data-dir DIR]", fs.Arg(0))
	}
	if err := auth.RevokeAllSessions(*dataDir); err != nil {
		return err
	}
	fmt.Printf("All active web sessions revoked in %s.\n", *dataDir)
	return nil
}
