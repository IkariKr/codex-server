package main

import (
	"bufio"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/IkariKr/codex-server/internal/appserver"
	"golang.org/x/term"
)

func quickStart() error {
	if !term.IsTerminal(int(os.Stdin.Fd())) {
		return fmt.Errorf("use codex-server serve for non-interactive startup")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:8790")
	if err != nil {
		return fmt.Errorf("端口已占用或无法监听 / Check port 8790 before starting another instance: %w", err)
	}
	defer listener.Close()
	if err := setupWindows(); err != nil {
		return err
	}
	return serve(nil, listener, func() {
		const url = "http://127.0.0.1:8790/"
		fmt.Println("请保持窗口开启 / Keep this window open. Ctrl+C to stop.", url)
		cmd := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", url)
		if cmd.Start() == nil {
			go cmd.Wait()
		}
	})
}

func setupWindows() error {
	bin, err := appserver.FindCodexBinary()
	if err != nil {
		return fmt.Errorf("请安装并登录 Codex Desktop 后重试 / Install and sign in to Codex Desktop: %w", err)
	}
	dir := defaultDataDir()
	if _, err := os.Lstat(filepath.Join(dir, "auth.json")); os.IsNotExist(err) {
		fmt.Println("首次启动，请设置独立的网页密码，至少 8 位，输入时不显示。\nCreate a separate web password (8+ characters, hidden).")
		if err := runPasswd(nil); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if os.Getenv("CODEX_DOT_DIR") == "" && os.Getenv("CODEX_DOT_EXE") == "" {
		if _, err := os.Stat(filepath.Join(filepath.Dir(exe), "codex-dot-tasks.exe")); err == nil && strings.EqualFold(filepath.Ext(bin.Path), ".exe") && filepath.IsAbs(bin.Path) {
			folder, err := dotFolder(filepath.Join(dir, "dot-folder.txt"))
			if err != nil {
				fmt.Println("dot 未启用 / dot disabled:", err)
			} else if folder != "" {
				if err := os.Setenv("CODEX_DOT_DIR", folder); err != nil {
					return err
				}
				if err := os.Setenv("CODEX_DOT_EXE", bin.Path); err != nil {
					return err
				}
				fmt.Println("dot:", folder)
			}
		} else {
			fmt.Println("普通聊天模式 / dot needs codex-dot-tasks.exe and a native Codex CLI.")
		}
	}
	return nil
}

func dotFolder(file string) (string, error) {
	data, err := os.ReadFile(file)
	if os.IsNotExist(err) {
		fmt.Println("可选，启用 dot 会连接个人房间并预载消息。拖入已受信任的项目文件夹或粘贴完整路径，直接回车跳过。\nOptional dot preview connects to your personal room. Drag a trusted project folder here or press Enter to skip.\n删除此文件可重新选择 / Delete to reset:", file)
		line, err := bufio.NewReader(os.Stdin).ReadString('\n')
		if err != nil {
			return "", err
		}
		folder, err := validateFolder(line)
		if err != nil {
			return "", err
		}
		return folder, os.WriteFile(file, []byte(folder), 0600)
	}
	if err != nil {
		return "", err
	}
	folder, err := validateFolder(string(data))
	if err != nil {
		return "", fmt.Errorf("delete %s to reset: %w", file, err)
	}
	return folder, nil
}

func validateFolder(line string) (string, error) {
	path := strings.Trim(strings.TrimSpace(line), `"`)
	if path == "" {
		return "", nil
	}
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("需要绝对路径 / absolute path required")
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("请选择文件夹 / directory required")
	}
	return filepath.Clean(path), nil
}
