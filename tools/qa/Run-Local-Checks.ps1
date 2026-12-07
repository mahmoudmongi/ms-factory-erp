[CmdletBinding()]
param(
  [switch]$SkipInstall,
  [switch]$SkipAudit,
  [switch]$SkipEdgeFunctions
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
Set-Location $root

function Invoke-Check {
  param([string]$Name, [string]$Command, [string[]]$Arguments)
  Write-Host ""
  Write-Host "===== $Name =====" -ForegroundColor Cyan
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Name failed with exit code $LASTEXITCODE"
  }
  Write-Host "PASS: $Name" -ForegroundColor Green
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js 20+ is required. Install it from https://nodejs.org/" }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "npm is required and must be available on PATH." }
$nodeMajor = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($nodeMajor -lt 20) { throw "Node.js 20 or newer is required. Current major version: $nodeMajor" }

Write-Host "MS Factory ERP local verification" -ForegroundColor White
Write-Host "Repository: $root"
Write-Host "Node: $(node --version) | npm: $(npm --version)"

if (-not $SkipInstall) {
  if (-not (Test-Path (Join-Path $root "package-lock.json"))) { throw "package-lock.json is missing; refusing a non-reproducible install." }
  Invoke-Check "Clean dependency install (npm ci)" "npm" @("ci")
}

Invoke-Check "Static and workflow regression suite" "npm" @("run", "check:all")

if (-not $SkipAudit) {
  Invoke-Check "Dependency security audit (high severity)" "npm" @("audit", "--audit-level=high")
}

Invoke-Check "TypeScript and production bundle" "npm" @("run", "build")

if (-not $SkipEdgeFunctions) {
  if (-not (Get-Command deno -ErrorAction SilentlyContinue)) {
    throw "Deno 2+ is required for Edge Function checks. Install it from https://deno.com/"
  }
  Invoke-Check "Supabase Edge Function dependency install" "deno" @("install", "--config", "supabase/functions/deno.json")
  Invoke-Check "Supabase Edge Function typecheck" "deno" @("check", "--config", "supabase/functions/deno.json", "supabase/functions/admin-create-user/index.ts", "supabase/functions/username-login/index.ts")
}

Write-Host ""
Write-Host "ALL REQUESTED LOCAL CHECKS PASSED" -ForegroundColor Green
Write-Host "Build output: $root\dist"
