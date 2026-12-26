package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/IkariKr/codex-server/internal/appserver"
	"github.com/pelletier/go-toml/v2"
	"golang.org/x/term"
)

func quickStart(reset bool) error {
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
	mode, err := chooseMode(filepath.Join(defaultDataDir(), "startup-mode.txt"), reset, os.Stdin)
	if err != nil {
		return err
	}
	shared := mode == "desktop"
	return serve(nil, listener, shared, func() {
		if shared {
			go func() {
				const ws = "ws://127.0.0.1:3845"
				if err := connectDesktop(ws, func(ctx context.Context) error { return appserver.CheckReady(ctx, ws) }); err != nil {
					fmt.Println("Web 服务已启动 / Web access is running.", err)
				}
			}()
		} else {
			fmt.Println("独立模式 / Web only")
		}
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
		home := os.Getenv("CODEX_HOME")
		if home == "" {
			user, err := os.UserHomeDir()
			if err != nil {
				return "", err
			}
			home = filepath.Join(user, ".codex")
		}
		return trustedDotFolder(home)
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

// Auto-discovered choices are never saved. Recheck Codex trust on each launch.
func trustedDotFolder(home string) (string, error) {
	if !filepath.IsAbs(home) {
		return "", fmt.Errorf("CODEX_HOME must be absolute")
	}
	data, err := os.ReadFile(filepath.Join(home, "config.toml"))
	if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	var config struct {
		Projects map[string]struct {
			Trust string `toml:"trust_level"`
		} `toml:"projects"`
	}
	if toml.Unmarshal(data, &config) != nil {
		return "", fmt.Errorf("无法读取信任设置 / Check Codex config.toml")
	}
	cwd, _ := os.Getwd()
	var choices []string
	for path, project := range config.Projects {
		if project.Trust != "trusted" || !filepath.IsAbs(path) || filepath.Clean(path) != path || strings.HasPrefix(path, `\\`) || filepath.Dir(path) == path {
			continue
		}
		choices = append(choices, path)
	}
	sort.Strings(choices)
	for _, path := range choices {
		if strings.EqualFold(path, cwd) {
			return cwd, nil
		}
	}
	for _, path := range choices {
		if info, err := os.Lstat(path); err == nil && info.IsDir() && info.Mode()&os.ModeSymlink == 0 {
			return path, nil
		}
	}
	return "", fmt.Errorf("请先在 Codex 中打开并信任一个项目，再重启服务 / Trust a project in Codex, then restart")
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

func chooseMode(file string, reset bool, in io.Reader) (string, error) {
	if !reset {
		data, err := os.ReadFile(file)
		if err != nil && !os.IsNotExist(err) {
			return "", err
		}
		switch mode := strings.TrimSpace(string(data)); mode {
		case "desktop", "web":
			return mode, nil
		}
	}
	fmt.Println("选择运行模式 / Startup mode")
	fmt.Println("  [1] 桌面联动（推荐，默认）共享任务进度 / Share sessions with Codex Desktop (recommended)")
	fmt.Println("  [2] 独立模式，不启动桌面端 / Web only")
	fmt.Println("输入 1 或 2，回车默认联动 / Enter for 1")
	reader := bufio.NewReader(in)
	read := func() (string, error) {
		line, err := reader.ReadString('\n')
		return strings.ToLower(strings.TrimSpace(line)), err
	}
	mode := ""
	for mode == "" {
		line, err := read()
		if err != nil {
			return "", err
		}
		switch line {
		case "", "1":
			mode = "desktop"
		case "2":
			mode = "web"
		default:
			fmt.Println("1 / 2 ?")
		}
	}
	fmt.Println("记住选择？[Y/n] Remember choice?   重新选择 / Change: codex-server.exe setup")
	for {
		line, err := read()
		if err != nil {
			return "", err
		}
		switch line {
		case "", "y", "yes":
			return mode, os.WriteFile(file, []byte(mode), 0600)
		case "n", "no":
			if reset {
				if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
					return "", err
				}
			}
			return mode, nil
		default:
			fmt.Println("Y / n ?")
		}
	}
}
