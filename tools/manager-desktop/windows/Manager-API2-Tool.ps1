# MS Factory ERP - Manager Desktop API2 Read-Only Tool
# Compatible with Windows PowerShell 5.1 and PowerShell 7. No Python or extra modules.
# This tool performs GET requests only. It never writes to Manager or uploads data.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function U([string]$s) { return [regex]::Unescape($s) }
function Write-Title {
    Clear-Host
    Write-Host (U '\u0645\u0633\u062a\u0643\u0634\u0641 Manager API2 - \u0642\u0631\u0627\u0621\u0629 \u0641\u0642\u0637') -ForegroundColor Cyan
    Write-Host (U '\u0644\u0627 \u064a\u0642\u0648\u0645 \u0628\u062a\u0639\u062f\u064a\u0644 \u0623\u0648 \u062d\u0630\u0641 \u0623\u064a \u0628\u064a\u0627\u0646\u0627\u062a \u0641\u064a Manager.') -ForegroundColor Green
    Write-Host ''
}
function Get-SecureToken {
    $secure = Read-Host (U '\u0623\u062f\u062e\u0644 Manager Access Token \u0628\u0634\u0643\u0644 \u0622\u0645\u0646') -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $secure.Dispose()
    }
}
function Test-ApiUrl([string]$value) {
    $uri = $null
    if (-not [Uri]::TryCreate($value, [UriKind]::Absolute, [ref]$uri)) {
        throw (U '\u0631\u0627\u0628\u0637 API2 \u063a\u064a\u0631 \u0635\u0627\u0644\u062d.')
    }
    if ($uri.Scheme -notin @('http','https')) { throw 'Only HTTP or HTTPS is supported.' }
    if ($uri.Scheme -eq 'http' -and $uri.Host -notin @('127.0.0.1','localhost','::1')) {
        throw (U '\u0644\u0644\u0623\u0645\u0627\u0646: HTTP \u0645\u0633\u0645\u0648\u062d \u0641\u0642\u0637 \u0644\u0644\u0627\u062a\u0635\u0627\u0644 \u0627\u0644\u0645\u062d\u0644\u064a.')
    }
    if ($uri.AbsolutePath.TrimEnd('/') -ne '/api2') { throw (U '\u064a\u062c\u0628 \u0623\u0646 \u064a\u0646\u062a\u0647\u064a \u0627\u0644\u0631\u0627\u0628\u0637 \u0628\u0640 /api2') }
    return $value.TrimEnd('/')
}
function Invoke-ManagerGet([string]$url, [string]$token) {
    $headers = @{ 'X-API-KEY' = $token; 'Accept' = 'application/json' }
    try {
        return Invoke-RestMethod -Uri $url -Method Get -Headers $headers -TimeoutSec 45 -UseBasicParsing
    } catch {
        $status = ''
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = ' HTTP ' + [int]$_.Exception.Response.StatusCode
        }
        throw ((U '\u0641\u0634\u0644 \u0637\u0644\u0628 \u0627\u0644\u0642\u0631\u0627\u0621\u0629.') + $status + ' ' + $_.Exception.Message)
    }
}
function Save-Json($data, [string]$prefix, [string]$folder) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $file = Join-Path $folder ($prefix + '-' + $stamp + '.json')
    $json = ConvertTo-Json -InputObject $data -Depth 100
    [System.IO.File]::WriteAllText($file, $json, (New-Object System.Text.UTF8Encoding($true)))
    return $file
}

Write-Title
$baseUrl = Read-Host (U '\u0627\u0643\u062a\u0628 \u0631\u0627\u0628\u0637 Manager API2 [http://127.0.0.1:55667/api2]')
if ([string]::IsNullOrWhiteSpace($baseUrl)) { $baseUrl = 'http://127.0.0.1:55667/api2' }
try { $baseUrl = Test-ApiUrl $baseUrl } catch { Write-Host $_ -ForegroundColor Red; Read-Host 'Press Enter to exit'; exit 1 }

$token = Get-SecureToken
if ([string]::IsNullOrWhiteSpace($token)) { Write-Host (U '\u0644\u0645 \u064a\u062a\u0645 \u0625\u062f\u062e\u0627\u0644 \u0627\u0644\u0645\u0641\u062a\u0627\u062d.') -ForegroundColor Red; exit 1 }

$outFolder = Join-Path $PSScriptRoot 'Manager-API2-Exports'
New-Item -ItemType Directory -Path $outFolder -Force | Out-Null

try {
    Write-Host ''
    Write-Host (U '\u062c\u0627\u0631\u064a \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0648\u0642\u0631\u0627\u0621\u0629 \u0645\u062e\u0637\u0637 API2...') -ForegroundColor Yellow
    $schema = Invoke-ManagerGet -url $baseUrl -token $token
    $schemaFile = Save-Json $schema 'api2-schema' $outFolder
    Write-Host ((U '\u062a\u0645 \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0628\u0646\u062c\u0627\u062d. \u062d\u0641\u0638 \u0627\u0644\u0645\u062e\u0637\u0637: ') + $schemaFile) -ForegroundColor Green

    $routes = @()
    if ($schema -is [System.Collections.IDictionary] -and $schema.Contains('paths')) {
        foreach ($entry in $schema.paths.GetEnumerator()) {
            if ($entry.Value -and $entry.Value.Contains('get')) { $routes += [string]$entry.Key }
        }
    } elseif ($schema.PSObject.Properties['paths']) {
        foreach ($entry in $schema.paths.PSObject.Properties) {
            if ($entry.Value.PSObject.Properties['get']) { $routes += [string]$entry.Name }
        }
    }

    if ($routes.Count -gt 0) {
        Write-Host ''
        Write-Host (U '\u0645\u0633\u0627\u0631\u0627\u062a GET \u0627\u0644\u0645\u0643\u062a\u0634\u0641\u0629:') -ForegroundColor Cyan
        $routes | Sort-Object -Unique | ForEach-Object { Write-Host ('  ' + $_) }
    } else {
        Write-Host (U '\u0644\u0645 \u064a\u0643\u0646 \u0627\u0644\u0631\u062f \u0628\u0646\u0641\u0633 \u0628\u0646\u064a\u0629 OpenAPI. \u062a\u0645 \u062d\u0641\u0638 \u0627\u0644\u0631\u062f \u0644\u0644\u0645\u0631\u0627\u062c\u0639\u0629.') -ForegroundColor Yellow
    }

    Write-Host ''
    $choice = Read-Host (U '\u0647\u0644 \u062a\u0631\u064a\u062f \u0642\u0631\u0627\u0621\u0629 \u0645\u0633\u0627\u0631 GET \u0645\u062d\u062f\u062f\u061f \u0627\u0643\u062a\u0628 Y \u0644\u0646\u0639\u0645 \u0623\u0648 Enter \u0644\u0644\u062e\u0631\u0648\u062c')
    if ($choice -match '^[Yy]$') {
        $route = Read-Host (U '\u0627\u0643\u062a\u0628 \u0627\u0644\u0645\u0633\u0627\u0631 \u0643\u0645\u0627 \u0638\u0647\u0631\u060c \u0645\u062b\u0627\u0644 /customers')
        if (-not $route.StartsWith('/') -or $route.StartsWith('//') -or $route.Contains('..') -or $route -match '[\r\n]') {
            throw (U '\u0627\u0644\u0645\u0633\u0627\u0631 \u063a\u064a\u0631 \u0635\u0627\u0644\u062d.')
        }
        $encodedRoute = ($route -split '/' | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/'
        $data = Invoke-ManagerGet -url ($baseUrl + $encodedRoute) -token $token
        $safe = ($route.Trim('/') -replace '[^A-Za-z0-9._-]+','_')
        if ([string]::IsNullOrWhiteSpace($safe)) { $safe = 'root' }
        $saved = Save-Json $data $safe $outFolder
        Write-Host ((U '\u062a\u0645 \u062d\u0641\u0638 \u0627\u0644\u0646\u062a\u064a\u062c\u0629: ') + $saved) -ForegroundColor Green
    }
    Write-Host ''
    Write-Host (U '\u0627\u0646\u062a\u0647\u0649 \u0627\u0644\u0641\u062d\u0635. \u0644\u0645 \u064a\u062a\u0645 \u062a\u0639\u062f\u064a\u0644 Manager \u0623\u0648 \u0631\u0641\u0639 \u0623\u064a \u0628\u064a\u0627\u0646\u0627\u062a.') -ForegroundColor Green
    Write-Host ((U '\u0645\u062c\u0644\u062f \u0627\u0644\u0646\u062a\u0627\u0626\u062c: ') + $outFolder)
} catch {
    Write-Host ''
    Write-Host (U '\u062d\u062f\u062b \u062e\u0637\u0623: ') -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
} finally {
    $token = $null
    [GC]::Collect()
}
Write-Host ''
Read-Host (U '\u0627\u0636\u063a\u0637 Enter \u0644\u0644\u0625\u063a\u0644\u0627\u0642')
