param([Parameter(Mandatory)][string]$Source, [switch]$Release)
$ErrorActionPreference='Stop'
$root=Join-Path $Source 'codex-rs'
if ((git -C $root rev-parse HEAD) -ne '6d5485746bb95778e985fd7045971805cf0fa73e'){throw 'Wrong Codex revision'}
$dir=Join-Path $Source 'dot-helper'
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item "$PSScriptRoot/dot_tasks.rs" "$dir/main.rs"
Copy-Item "$PSScriptRoot/detail.rs","$PSScriptRoot/messaging.rs" $dir
Copy-Item "$root/Cargo.lock" $dir
@"
[package]
name="codex-dot-tasks"
version="0.1.0"
edition="2024"
[[bin]]
name="codex-dot-tasks"
path="main.rs"
[dependencies]
http="1"
base64="0.22"
uuid={version="1",features=["v4"]}
chrono="0.4"
codex-login={path="../codex-rs/login"}
codex-http-client={path="../codex-rs/http-client"}
codex-model-provider={path="../codex-rs/model-provider"}
serde_json="1"
url="2"
tokio={version="1",features=["macros","rt"]}
[profile.dev]
debug=0
"@ | Set-Content "$dir/Cargo.toml" -Encoding ascii
Get-Content "$root/Cargo.toml" | Select-Object -Skip 706 -First 13 | Where-Object {$_ -notmatch '^v8 '} | Add-Content "$dir/Cargo.toml" -Encoding ascii
Push-Location $root
try {
cargo +1.99.1 test -j 8 --manifest-path "$dir/Cargo.toml"
if ($LASTEXITCODE){throw 'Native tests failed'}
$profileArgs = @()
if ($Release) { $profileArgs = @('--release') }
cargo +1.99.1 build @profileArgs --locked -j 8 --manifest-path "$dir/Cargo.toml"
if ($LASTEXITCODE){throw 'Native build failed'}

} finally { Pop-Location }
