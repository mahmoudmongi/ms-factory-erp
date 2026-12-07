[CmdletBinding()]
param(
  [switch]$SkipInstall,
  [switch]$SkipAudit,
  [switch]$SkipEdgeFunctions
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
Set-Location $root
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20+ is required. Install it from https://nodejs.org/"
}
$args = @("tools/qa/run-local-checks.mjs")
if ($SkipInstall) { $args += "--skip-install" }
if ($SkipAudit) { $args += "--skip-audit" }
if ($SkipEdgeFunctions) { $args += "--skip-edge-functions" }
& node @args
if ($LASTEXITCODE -ne 0) { throw "Local QA runner failed with exit code $LASTEXITCODE" }
