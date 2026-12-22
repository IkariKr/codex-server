# No network or real process operations. Real files live in a unique temporary directory.
. "$PSScriptRoot/deploy-local.ps1"
$root=[IO.Directory]::CreateTempSubdirectory()
$install="$($root.FullName)/install"
$store=Join-Path $install deployments
$stage=Join-Path $install stage
$release=Join-Path $install release
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$state=@{running=$true; starts=0; stops=0; unhealthy=$false; busy=$false}
function Get-Listener {
    if ($state.running) { [pscustomobject]@{Id=10;HasExited=$false} }
}
function Test-Service([switch]$Idle) {
    if ($Idle -and $state.busy) {throw 'busy'}
}
function Stop-Owned($Process) { $state.running=$false; $state.stops++ }
function Start-Local {
    $state.running=$true
    $state.starts++
    Get-Listener
}
function Wait-Healthy($Process) {
    if ($state.unhealthy) { $state.unhealthy=$false; throw 'unhealthy' }
}
function Expect-Error([scriptblock]$Run,[string]$Pattern) {
    try { & $Run } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Missing expected error: $Pattern"
}
function Assert-Version([string]$Version,[bool]$HasHelper) {
    if (!$state.running -or (Get-Content "$install/$server") -ne $Version -or
        (Test-Path "$install/$helper") -ne $HasHelper) { throw 'Unexpected installation state' }
}
Set-Content "$install/$server" old
Set-Content "$stage/$server" new
Set-Content "$stage/$helper" native
Save-Pair $stage $release release
$state.busy=$true
Expect-Error {Switch-Release $release release} 'busy'
$state.busy=$false
Set-Content "$release/$helper" corrupted
Expect-Error {Switch-Release $release release} 'Checksum mismatch'
if ($state.stops) { throw 'Preflight interrupted the service' }
Set-Content "$release/$helper" native
$state.unhealthy=$true

Expect-Error {Switch-Release $release release} 'previous version restored'
Assert-Version old $false
$stamp='success'
Switch-Release $release release
Assert-Version new $true
$stamp='manual'
Switch-Release "$store/backup-success" backup
Assert-Version old $false
Assert-Pair "$store/backup-manual" "$store/backup-manual" backup
Write-Host 'PASS busy, tamper, failed health rollback, upgrade and manual rollback'
