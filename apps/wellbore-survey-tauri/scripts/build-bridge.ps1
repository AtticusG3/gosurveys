# Build the wellbore-survey-bridge for Tauri externalBin bundling.
# Output: bin/bridge-{target-triple}.exe (Windows) or bin/bridge-{target-triple} (Unix)
# Tauri expects: bridge-x86_64-pc-windows-msvc.exe, bridge-x86_64-apple-darwin, etc.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$bridgeDir = Join-Path $root "bridge-go"
$binDir = Join-Path $root "bin"

# Detect target from env (Tauri sets TAURI_ENV_PLATFORM, TAURI_ENV_ARCH) or use host
$platform = if ($env:TAURI_ENV_PLATFORM) { $env:TAURI_ENV_PLATFORM } else {
    if ($env:OS -eq "Windows_NT") { "windows" } else { "linux" }
}
$arch = if ($env:TAURI_ENV_ARCH) { $env:TAURI_ENV_ARCH } else {
    if ([Environment]::Is64BitOperatingSystem) { "x86_64" } else { "i686" }
}

$triple = switch ($platform) {
    "windows" { "${arch}-pc-windows-msvc" }
    "darwin"  { "${arch}-apple-darwin" }
    "linux"   { "${arch}-unknown-linux-gnu" }
    default   { "${arch}-pc-windows-msvc" }
}

$ext = if ($platform -eq "windows") { ".exe" } else { "" }
$outName = "bridge-$triple$ext"
$outPath = Join-Path $binDir $outName

if (-not (Test-Path $binDir)) {
    New-Item -ItemType Directory -Path $binDir -Force | Out-Null
}

$env:GOOS = switch ($platform) {
    "windows" { "windows" }
    "darwin"  { "darwin" }
    "linux"   { "linux" }
    default   { "windows" }
}
$env:GOARCH = switch ($arch) {
    "x86_64" { "amd64" }
    "aarch64" { "arm64" }
    "i686"   { "386" }
    default  { "amd64" }
}

Write-Host "[build-bridge] Building $outName (GOOS=$env:GOOS GOARCH=$env:GOARCH)"
Push-Location $bridgeDir
try {
    go build -o $outPath ./cmd/bridge
    if ($LASTEXITCODE -ne 0) { throw "go build failed (exit $LASTEXITCODE)" }
    Write-Host "[build-bridge] Output: $outPath"
} finally {
    Pop-Location
}
