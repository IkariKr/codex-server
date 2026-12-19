package appserver

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const packageScript = `$pkg=Get-AppxPackage -Name OpenAI.Codex | Sort-Object {[version]$_.Version} -Descending | Select-Object -First 1;
$exe=''; if ($pkg.InstallLocation) { $exe=Join-Path $pkg.InstallLocation 'app\resources\codex.exe' };
`

func powershell(ctx context.Context, script string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	shell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	cmd := exec.CommandContext(ctx, shell, "-NoLogo", "-NonInteractive", "-NoProfile", "-Command", `$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);`+script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Output()
}

func registeredDesktop() string {
	out, err := powershell(context.Background(), packageScript+"$exe")
	if err != nil {
		return ""
	}
	p := strings.TrimSpace(string(out))
	if v, _ := desktopVersion(p); v != "" {
		return p
	}
	return ""
}

func inspectListener(ctx context.Context, addr string, port int) RuntimeHealth {
	// addr and port were parsed as a numeric loopback IP and uint16. Never
	// export process command lines (they may include credentials).
	script := fmt.Sprintf(`$owners=@(Get-NetTCPConnection -State Listen -LocalPort %d | Where-Object LocalAddress -eq '%s' | Select-Object -ExpandProperty OwningProcess -Unique);
 if ($owners.Count -ne 1) {exit 1}
 $p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$owners[0])
 if ($p.Name -ne 'codex.exe' -or $p.CommandLine -notmatch '(?:^|\s)"?app-server"?(?:\s|$)') {exit 1}
 $needs=$p.CommandLine -match 'features\.code_mode_host=true\b'
 [pscustomobject]@{PID=[int]$p.ProcessId;Path=$p.ExecutablePath;Installed=$exe;NeedsHost=$needs} | ConvertTo-Json -Compress`, port, addr)
	out, err := powershell(ctx, packageScript+script)
	var p struct {
		PID             int
		Path, Installed string
		NeedsHost       bool
	}
	if err != nil || json.Unmarshal(out, &p) != nil {
		return RuntimeHealth{State: "unknown", Reason: "cannot identify local app-server listener"}
	}
	return classifyRuntime(p.PID, p.Path, p.Installed, p.NeedsHost)
}
