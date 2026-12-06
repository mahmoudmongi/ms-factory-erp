# MS Factory ERP - Manager Desktop API2 Data Exporter
# ASCII-only source for Windows PowerShell 5.1 and PowerShell 7.
# GET requests only. No Python. No writes to Manager. No cloud upload.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Get-SecureToken {
    $secure = Read-Host 'Enter Manager Access Token (input is hidden)' -AsSecureString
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
        throw 'Invalid API2 URL.'
    }
    if ($uri.Scheme -notin @('http','https')) { throw 'Only HTTP or HTTPS is supported.' }
    if ($uri.Scheme -eq 'http' -and $uri.Host -notin @('127.0.0.1','localhost','::1')) {
        throw 'Security check: HTTP is allowed only for localhost.'
    }
    if ($uri.AbsolutePath.TrimEnd('/') -ne '/api2') { throw 'The URL must end with /api2.' }
    return $value.TrimEnd('/')
}

function Invoke-ManagerGet([string]$url, [string]$token) {
    $headers = @{ 'X-API-KEY' = $token; 'Accept' = 'application/json' }
    try {
        return Invoke-RestMethod -Uri $url -Method Get -Headers $headers -TimeoutSec 90 -UseBasicParsing
    } catch {
        $status = ''
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = ' HTTP ' + [int]$_.Exception.Response.StatusCode
        }
        throw ('GET request failed.' + $status + ' ' + $_.Exception.Message)
    }
}

function Get-ResponseRecords($data) {
    if ($null -eq $data) { return @{ IsCollection = $true; Records = @(); Raw = $data } }
    if ($data -is [System.Array] -or $data -is [System.Collections.IList]) {
        return @{ IsCollection = $true; Records = @($data); Raw = $data }
    }
    foreach ($key in @('items','data','results','value','records')) {
        $prop = $data.PSObject.Properties[$key]
        if ($prop -and ($prop.Value -is [System.Array] -or $prop.Value -is [System.Collections.IList])) {
            return @{ IsCollection = $true; Records = @($prop.Value); Raw = $data }
        }
    }
    return @{ IsCollection = $false; Records = @(); Raw = $data }
}

function Save-Json($data, [string]$file) {
    $json = ConvertTo-Json -InputObject $data -Depth 100
    [System.IO.File]::WriteAllText($file, $json, (New-Object System.Text.UTF8Encoding($true)))
}

Write-Host 'Manager Desktop API2 - READ ONLY DATA EXPORT' -ForegroundColor Cyan
Write-Host 'This tool exports actual records to local JSON files.' -ForegroundColor Green
Write-Host 'It does not modify Manager or upload data anywhere.' -ForegroundColor Green
Write-Host ''

$baseUrl = Read-Host 'Manager API2 URL [http://127.0.0.1:55667/api2]'
if ([string]::IsNullOrWhiteSpace($baseUrl)) { $baseUrl = 'http://127.0.0.1:55667/api2' }
try { $baseUrl = Test-ApiUrl $baseUrl }
catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Read-Host 'Press Enter to exit'
    exit 1
}

$token = Get-SecureToken
if ([string]::IsNullOrWhiteSpace($token)) {
    Write-Host 'No token was entered.' -ForegroundColor Red
    Read-Host 'Press Enter to exit'
    exit 1
}

$outFolder = Join-Path $PSScriptRoot 'Manager-API2-Exports'
New-Item -ItemType Directory -Path $outFolder -Force | Out-Null
$runStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$manifest = New-Object System.Collections.Generic.List[object]

# Candidate business-data GET routes. Routes absent from this Manager version are skipped.
# Access-token endpoints and all write methods are intentionally excluded.
$groups = [ordered]@{
    'Master data' = @('/chart-of-accounts','/customers','/suppliers','/inventory-items','/non-inventory-items','/employees','/divisions','/bank-and-cash-accounts','/exchange-rates','/custom-inventory-locations')
    'Sales and receipts' = @('/sales-invoices','/sales-invoice-lines','/sales-invoice-footers','/receipts','/receipt-lines','/receipt-footers','/credit-notes','/credit-note-lines','/debit-notes','/debit-note-lines','/delivery-notes','/delivery-note-lines')
    'Purchases and payments' = @('/purchase-invoices','/purchase-invoice-lines','/purchase-invoice-footers','/payments','/payment-lines','/payment-footers','/goods-receipts','/goods-receipt-lines','/goods-receipt-footers')
    'Accounting, inventory and production' = @('/journal-entries','/journal-entry-lines','/journal-entry-footers','/inventory-item-transactions','/inventory-transfers','/inventory-transfer-lines','/inventory-write-offs','/inventory-write-off-costs','/production-orders','/production-order-costs','/fixed-assets','/depreciation-entries')
}

try {
    Write-Host 'Connecting and retrieving the API2 schema...' -ForegroundColor Yellow
    $schema = Invoke-ManagerGet -url $baseUrl -token $token
    if (-not $schema.paths) { throw 'The response has no OpenAPI paths. Check the API2 URL.' }
    $schemaFile = Join-Path $outFolder ("api2-schema-$runStamp.json")
    Save-Json $schema $schemaFile
    Write-Host ('Connected. Schema saved: ' + $schemaFile) -ForegroundColor Green

    $selected = New-Object System.Collections.Generic.List[string]
    $groupNames = @($groups.Keys)
    Write-Host ''
    Write-Host 'Choose data groups to export:' -ForegroundColor Cyan
    for ($i = 0; $i -lt $groupNames.Count; $i++) {
        $name = $groupNames[$i]
        Write-Host ("  {0}) {1} ({2} candidate routes)" -f ($i + 1),$name,$groups[$name].Count)
    }
    Write-Host '  A) All groups'
    Write-Host '  Q) Quit without exporting'
    $choice = (Read-Host 'Enter a group number or A').Trim()

    if ($choice -match '^[Qq]$') {
        Write-Host 'Cancelled. No data routes were exported.'
        exit 0
    } elseif ($choice -match '^[Aa]$') {
        foreach ($name in $groupNames) {
            foreach ($route in $groups[$name]) { $selected.Add($route) }
        }
    } elseif ($choice -match '^[1-4]$') {
        $groupName = $groupNames[[int]$choice - 1]
        foreach ($route in $groups[$groupName]) { $selected.Add($route) }
    } else {
        throw 'Invalid selection.'
    }

    $pageSize = 200
    $totalRecords = 0
    $successCount = 0
    $errorCount = 0

    foreach ($route in $selected) {
        $pathProperty = $schema.paths.PSObject.Properties[$route]
        if (-not $pathProperty -or -not $pathProperty.Value.get) {
            Write-Host ("SKIP (not available): " + $route) -ForegroundColor DarkYellow
            $manifest.Add([pscustomobject]@{ path=$route; status='not_available'; records=0; pages=0; file='' })
            continue
        }

        $parameters = @($pathProperty.Value.get.parameters | ForEach-Object { $_.name })
        $supportsPaging = ($parameters -contains 'skip' -and $parameters -contains 'pageSize')
        $allRecords = New-Object System.Collections.Generic.List[object]
        $pages = 0
        $rawSingle = $null
        $collectionResponse = $true
        $offset = 0

        try {
            do {
                $query = @()
                if ($supportsPaging) {
                    $query += 'pageSize=' + $pageSize
                    $query += 'skip=' + $offset
                }
                $url = $baseUrl + $route
                if ($query.Count -gt 0) { $url += '?' + ($query -join '&') }

                $response = Invoke-ManagerGet -url $url -token $token
                $parsed = Get-ResponseRecords $response
                $pages++

                if (-not $parsed.IsCollection) {
                    $collectionResponse = $false
                    $rawSingle = $response
                    break
                }

                foreach ($record in $parsed.Records) { $allRecords.Add($record) }
                if (-not $supportsPaging -or $parsed.Records.Count -lt $pageSize) { break }

                $offset += $pageSize
                if ($pages -ge 1000) { throw 'Safety stop: reached 1000 pages for one route.' }
            } while ($true)

            $safe = $route.Trim('/') -replace '[^A-Za-z0-9._-]+','_'
            $file = Join-Path $outFolder ($safe + '-' + $runStamp + '.json')
            if ($collectionResponse) {
                Save-Json $allRecords.ToArray() $file
                $count = $allRecords.Count
            } else {
                Save-Json $rawSingle $file
                $count = -1
            }

            if ($count -ge 0) { $totalRecords += $count }
            $successCount++
            $manifest.Add([pscustomobject]@{ path=$route; status='exported'; records=$count; pages=$pages; file=[IO.Path]::GetFileName($file) })
            $countText = if ($count -ge 0) { [string]$count } else { 'saved; response shape requires review' }
            Write-Host ("OK {0} | records: {1} | pages: {2}" -f $route,$countText,$pages) -ForegroundColor Green
        } catch {
            $errorCount++
            $manifest.Add([pscustomobject]@{ path=$route; status='error'; records=0; pages=$pages; file=''; error=$_.Exception.Message })
            Write-Host ("FAILED {0}: {1}" -f $route,$_.Exception.Message) -ForegroundColor Red
        }
    }

    $manifestFile = Join-Path $outFolder ("export-manifest-$runStamp.json")
    Save-Json $manifest.ToArray() $manifestFile
    Write-Host ''
    Write-Host 'EXPORT FINISHED' -ForegroundColor Cyan
    Write-Host ("Successful routes: {0} | Failed routes: {1} | Total records: {2}" -f $successCount,$errorCount,$totalRecords) -ForegroundColor Green
    Write-Host ('Output folder: ' + $outFolder) -ForegroundColor Green
    Write-Host ('Manifest: ' + $manifestFile) -ForegroundColor Green
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
} finally {
    $token = $null
    [GC]::Collect()
}

Write-Host ''
Read-Host 'Press Enter to close'
