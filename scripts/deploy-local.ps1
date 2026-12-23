#requires -Version 7.3
[CmdletBinding()]
param(
    [ValidateSet('Check','Build','Deploy','Rollback','Start')]
    [string]$Action='Check',
    [string]$Source=$env:CODEX_SOURCE,
    [string]$Package
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$repo=Split-Path $PSScriptRoot
$workspace=Split-Path $repo
$data=Join-Path (Split-Path $workspace) 'codex-server-data'
$install=Join-Path $env:LOCALAPPDATA 'Programs/codex-server'
$store=Join-Path $install 'deployments'
$server='codex-server.exe'
$helper='codex-dot-tasks.exe'
$exe=Join-Path $install $server
$port=8790
$upstream='ws://127.0.0.1:3845'
$base="http://127.0.0.1:$port"
$arguments=@('serve','--listen',"127.0.0.1:$port",'--upstream-ws',$upstream,'--spawn-app-server=false','--no-auth','--data-dir',$data)
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss-fff'

function Invoke-Checked([string]$Program,[string[]]$Parameters) {
    & $Program @Parameters
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}

function Get-Pair([string]$Dir) {
    $files=[ordered]@{}
    foreach ($name in @($server,$helper)) {
        $path=Join-Path $Dir $name
        if (Test-Path -LiteralPath $path -PathType Leaf) {
            $files[$name]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
        } elseif ($name -eq $server) { throw "Missing $path" }
    }
    return $files
}

function Save-Pair([string]$From,[string]$To,[string]$Kind) {
    $hashes=Get-Pair $From
    if ($Kind -eq 'release' -and !$hashes.Contains($helper)) { throw 'Missing dot helper' }
    New-Item -ItemType Directory -Path $To | Out-Null
    foreach ($name in $hashes.Keys) { Copy-Item -LiteralPath (Join-Path $From $name) -Destination $To }
    @{kind=$Kind; files=$hashes; created=(Get-Date).ToString('o')} |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $To 'manifest.json')
    Assert-Pair $To $To $Kind
}

function Assert-Pair([string]$ManifestDir,[string]$Dir,[string]$Kind) {
    $manifest=Get-Content -LiteralPath (Join-Path $ManifestDir 'manifest.json') -Raw | ConvertFrom-Json -AsHashtable
    $actual=Get-Pair $Dir
    if ($manifest.kind -ne $Kind -or $manifest.files.Count -ne $actual.Count -or
        ($Kind -eq 'release' -and !$actual.Contains($helper))) { throw 'Unexpected package contents' }
    foreach ($name in $actual.Keys) {
        if ($manifest.files[$name] -ne $actual[$name]) { throw "Checksum mismatch for $name" }
    }
}

function Build-Release {
    if (!$Source) { throw 'Supply -Source pointing at the pinned OpenAI Codex checkout' }
    if ($env:DOT_TEST -eq "1" -or $env:DOT_AUTOMATIONS_TEST -eq "1") { throw "Disable live test variables before packaging" }
    $checkout=(Resolve-Path -LiteralPath $Source).Path
    $stage=Join-Path $repo "dist/stage-$stamp"
    New-Item -ItemType Directory -Path $stage | Out-Null
    Push-Location (Join-Path $repo 'frontend')
    try {
        Invoke-Checked npm.cmd @('ci','--no-audit','--no-fund')
        Invoke-Checked node (@('--experimental-strip-types','--test') + @(Get-ChildItem -Filter '*.test.mjs' -Name))
        Invoke-Checked npx.cmd @('--no-install','playwright','test')
        Invoke-Checked npm.cmd @('run','build')
    } finally { Pop-Location }
    Push-Location $repo
    try {
        & ./native/dot/build.ps1 -Source $checkout
        Copy-Item -LiteralPath (Join-Path $checkout "dot-helper/target/debug/$helper") -Destination $stage
        Invoke-Checked go @('test','./...')
        $version=(Get-Content frontend/package.json -Raw | ConvertFrom-Json).version
        Invoke-Checked go @('build','-trimpath','-ldflags',"-s -w -X main.Version=$version-local.$stamp",'-o',(Join-Path $stage $server),'./cmd/codex-server')
        Invoke-Checked (Join-Path $stage $server) @('version')
        $release=Join-Path $repo "dist/release-$stamp"
        Save-Pair $stage $release release
        Write-Host "Release: $release"
    } finally { Pop-Location }
}

function Get-Listener {
    $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq $port -and $_.LocalAddress -in @("127.0.0.1","0.0.0.0","::") })
    if (!$listeners.Count) { return }
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') { throw 'Unexpected listener' }
    $proc=Get-Process -Id $listeners[0].OwningProcess
    if ($proc.Path -ne $exe) { throw 'Port owned by a different executable' }
    $line=(Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.Id)").CommandLine
    $expected=($arguments -join ' ')
    if (($line.TrimEnd().Replace('"','') -cne "$exe $expected")) { throw 'Launch arguments changed, refusing replacement' }
    return $proc
}

function Test-Service([switch]$Idle) {
    $health=Invoke-RestMethod "$base/api/health" -TimeoutSec 3 -MaximumRedirection 0
    $dot=Invoke-RestMethod "$base/api/dot/status" -TimeoutSec 3 -MaximumRedirection 0
    if (!$health.ok -or !$health.connected -or $health.upstreamUrl -ne $upstream -or !$dot.configured) {
        throw 'Service, upstream or dot unavailable'
    }
    if ($Idle -and ($health.pendingApprovals -or $dot.busy)) {
        throw 'Pending approvals or active dot session. Retry when idle.'
    }
}

function Start-Local {
    if (Get-Listener) { throw 'Port already occupied' }
    $info=[Diagnostics.ProcessStartInfo]::new($exe)
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.WorkingDirectory=$workspace
    $info.Environment['CODEX_DOT_DIR']=$workspace
    $info.Environment['CODEX_DOT_EXE']=$dotExe
    foreach ($arg in $arguments) { $info.ArgumentList.Add($arg) }
    return [Diagnostics.Process]::Start($info)
}

function Wait-Healthy($Process) {
    foreach ($attempt in 1..15) {
        Start-Sleep -Seconds 1
        if ($Process.HasExited) { throw 'Service exited during startup' }
        try {
            $owner=Get-Listener
            if ($owner -and $owner.Id -eq $Process.Id) { Test-Service; return }
        } catch { if ($attempt -eq 15) { throw } }
    }
    throw 'Startup timed out'
}

function Stop-Owned($Process) {
    if (!$Process.HasExited) {
        if ($Process.Path -ne $exe) { throw 'Unexpected process' }
        Stop-Process -InputObject $Process -ErrorAction Stop
        if (!$Process.WaitForExit(10000)) { throw 'Shutdown timed out' }
    }
}

function Install-Pair([string]$Dir,[string]$Kind) {
    Assert-Pair $Dir $Dir $Kind
    foreach ($name in @($helper,$server)) {
        $src=Join-Path $Dir $name
        $dest=Join-Path $install $name
        if (Test-Path -LiteralPath $src) {
            if ((Test-Path -LiteralPath $dest) -and
                (Get-FileHash -LiteralPath $src).Hash -eq (Get-FileHash -LiteralPath $dest).Hash) { continue }
            $tmp="$dest.$stamp.tmp"
            Copy-Item -LiteralPath $src -Destination $tmp
            [IO.File]::Move($tmp,$dest,$true)
        } elseif ($name -eq $helper -and (Test-Path -LiteralPath $dest)) {
            [IO.File]::Move($dest,(Join-Path $store "retired-$stamp-$helper"))
        }
    }
    Assert-Pair $Dir $install $Kind
}

function Switch-Release([string]$Dir,[string]$Kind) {
    Assert-Pair $Dir $Dir $Kind
    $old=Get-Listener
    if (!$old) { throw 'Expected running local service' }
    Test-Service -Idle
    $backup=Join-Path $store "backup-$stamp"
    Save-Pair $install $backup backup
    Write-Host "Backup: $backup"
    Test-Service -Idle
    if ($old.HasExited -or (Get-Listener).Id -ne $old.Id) { throw 'Listener changed' }
    Stop-Owned $old
    $new=$null
    try {
        Install-Pair $Dir $Kind
        $new=Start-Local
        Wait-Healthy $new
        Write-Host "Healthy: $base PID $($new.Id)"
    } catch {
        $reason=$_.Exception.Message
        if ($new) { Stop-Owned $new }
        if (Get-Listener) { throw "Another instance started. Inspect before restoring $backup" }
        Install-Pair $backup backup
        Wait-Healthy (Start-Local)
        throw "Switch failed, previous version restored: $reason"
    }
}

function Invoke-Deployment {
    if ($Action -eq 'Build') { Build-Release; return }
    $app=Get-Process ChatGPT -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1
    if (!$app) { throw 'Start ChatGPT Desktop first' }
    $dotExe=Join-Path (Split-Path $app.Path) 'resources/codex.exe'
    if (!(Test-Path -LiteralPath $dotExe -PathType Leaf) -or !(Test-Path -LiteralPath $data -PathType Container)) {
        throw 'Missing desktop CLI or data directory'
    }
    if ($Action -eq 'Start') {
        $started=Start-Local
        try { Wait-Healthy $started } catch { Stop-Owned $started; throw }
        return
    }
    if ($Action -eq 'Check') {
        $current=Get-Listener
        if (!$current) { throw 'Service not running' }
        Test-Service
        if ($Package) { Assert-Pair $Package $Package release }
        Write-Host "Healthy: $base PID $($current.Id), CLI $dotExe"
        Test-Service -Idle
        Write-Host 'Development host ready; connected clients may reconnect'
        return
    }
    if (!$Package) { throw 'Pass an explicit -Package directory' }
    $dir=Get-Item -LiteralPath $Package
    $rollback=$Action -eq 'Rollback'
    $parent=if ($rollback) { $store } else { Join-Path $repo dist }
    $kind=if ($rollback) { 'backup' } else { 'release' }
    if (!$dir.PSIsContainer -or $dir.Parent.FullName -ne $parent -or $dir.Name -notlike "$kind-*" -or $dir.LinkType) {
        throw "Expected $parent/$kind-*"
    }
    Switch-Release $dir.FullName $kind
}

if ($MyInvocation.InvocationName -ne '.') {
    $mutex=[Threading.Mutex]::new($false,'Local\CodexServerDeployment8790')
    $held=$false
    try {
        try { $held=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held=$true }
        if (!$held) { throw 'Another deployment is in progress' }
        Invoke-Deployment
    } finally {
        if ($held) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}
