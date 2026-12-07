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
$nodeArgs = @("tools/qa/run-local-checks.mjs")
if ($SkipInstall) { $nodeArgs += "--skip-install" }
if ($SkipAudit) { $nodeArgs += "--skip-audit" }
if ($SkipEdgeFunctions) { $nodeArgs += "--skip-edge-functions" }
& node @nodeArgs
if ($LASTEXITCODE -ne 0) { throw "Local QA runner failed with exit code $LASTEXITCODE" }
