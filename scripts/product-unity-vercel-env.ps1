# Consumer Main Agent — Hub bridge env + optional dual-project push.
# Prereq: npx vercel login && npx vercel link  (in repo root)
# Usage:  pwsh scripts/product-unity-vercel-env.ps1
#         pwsh scripts/product-unity-vercel-env.ps1 -Push
#         pwsh scripts/product-unity-vercel-env.ps1 -Push -PushHub

param(
  [switch]$Push,
  [switch]$PushHub,
  [string]$HubOrigin = "https://hub.rimvio.com"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $repoRoot ".env.local"
$hubMono = Join-Path $repoRoot "rimvio-agent-and-hub"

$consumerKeys = @(
  "NEXT_PUBLIC_RIMVIO_HUB_URL",
  "RIMVIO_HUB_URL",
  "RIMVIO_HUB_API_TOKEN",
  "NEXT_PUBLIC_RIMVIO_HUB_AUTO_CONNECT",
  "RIMVIO_MAIN_LLM_PROVIDER",
  "RIMVIO_MAIN_LLM_MODEL"
)

function Read-EnvLine([string]$path, [string]$key) {
  if (-not (Test-Path $path)) { return $null }
  $line = Select-String -Path $path -Pattern "^$([regex]::Escape($key))=" | Select-Object -First 1
  if (-not $line) { return $null }
  return ($line.Line -split "=", 2)[1].Trim().Trim('"').Trim("'")
}

Write-Host "=== Rimvio Consumer — product unity ===" -ForegroundColor Cyan
Write-Host "Hub origin (default): $HubOrigin"
Write-Host ""

foreach ($key in $consumerKeys) {
  $val = Read-EnvLine $envFile $key
  $status = if ($val) { "set" } else {
    if ($key -eq "NEXT_PUBLIC_RIMVIO_HUB_URL" -or $key -eq "RIMVIO_HUB_URL") { "recommend: $HubOrigin" } else { "—" }
  }
  Write-Host ("  {0,-36} {1}" -f $key, $status)
}

if (-not (Test-Path $envFile)) {
  Write-Host ""
  Write-Host "Tip: copy .env.example → .env.local and set Hub URLs" -ForegroundColor Yellow
}

if (-not $Push) {
  Write-Host ""
  Write-Host "Dry-run. -Push uploads consumer project; -PushHub also runs rimvio-agent-and-hub script." -ForegroundColor DarkGray
  exit 0
}

function Push-Key([string]$key, [string]$value) {
  if ([string]::IsNullOrWhiteSpace($value)) { return }
  Write-Host "Pushing $key …" -ForegroundColor Green
  foreach ($target in @("production", "preview", "development")) {
    $value | npx vercel env add $key $target --force 2>&1 | Out-Null
    Write-Host "    $key ($target)"
  }
}

Push-Location $repoRoot
try {
  $hubUrl = Read-EnvLine $envFile "NEXT_PUBLIC_RIMVIO_HUB_URL"
  if (-not $hubUrl) { $hubUrl = $HubOrigin }
  Push-Key "NEXT_PUBLIC_RIMVIO_HUB_URL" $hubUrl
  $serverUrl = Read-EnvLine $envFile "RIMVIO_HUB_URL"
  if (-not $serverUrl) { $serverUrl = $hubUrl }
  Push-Key "RIMVIO_HUB_URL" $serverUrl

  foreach ($key in $consumerKeys) {
    if ($key -eq "NEXT_PUBLIC_RIMVIO_HUB_URL" -or $key -eq "RIMVIO_HUB_URL") { continue }
    Push-Key $key (Read-EnvLine $envFile $key)
  }
} finally {
  Pop-Location
}

if ($PushHub -and (Test-Path $hubMono)) {
  & (Join-Path $hubMono "scripts\product-unity-vercel-env.ps1") -Push
}

Write-Host "Consumer env push finished." -ForegroundColor Cyan
