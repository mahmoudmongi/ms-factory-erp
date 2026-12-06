# MS Factory ERP - Manager Desktop API2 Data Exporter (Read Only)
# Windows PowerShell 5.1 / PowerShell 7. GET only. No Python required.
# Exports actual records locally; never writes to Manager or uploads data.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function U([string]$s) { return [regex]::Unescape($s) }
function Show-Title {
    Clear-Host
    Write-Host (U '\u0645\u0635\u062f\u0651\u0631 \u0628\u064a\u0627\u0646\u0627\u062a Manager API2 - \u0642\u0631\u0627\u0621\u0629 \u0641\u0642\u0637') -ForegroundColor Cyan
    Write-Host (U '\u0633\u064a\u062a\u0645 \u062a\u0635\u062f\u064a\u0631 \u0627\u0644\u0633\u062c\u0644\u0627\u062a \u0641\u0639\u0644\u064a\u064b\u0627 \u0625\u0644\u0649 \u0645\u0644\u0641\u0627\u062a JSON \u0645\u062d\u0644\u064a\u0629.') -ForegroundColor Green
    Write-Host (U '\u0644\u0627 \u064a\u062a\u0645 \u062a\u0639\u062f\u064a\u0644 Manager \u0623\u0648 \u0631\u0641\u0639 \u0623\u064a \u0628\u064a\u0627\u0646\u0627\u062a \u0625\u0644\u0649 \u0627\u0644\u0625\u0646\u062a\u0631\u0646\u062a.') -ForegroundColor Green
    Write-Host ''
}
function Get-SecureToken {
    $secure = Read-Host (U '\u0623\u062f\u062e\u0644 Manager Access Token (\u0644\u0646 \u064a\u0638\u0647\u0631 \u0623\u062b\u0646\u0627\u0621 \u0627\u0644\u0643\u062a\u0627\u0628\u0629)') -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose() }
}
function Test-ApiUrl([string]$value) {
    $uri = $null
    if (-not [Uri]::TryCreate($value, [UriKind]::Absolute, [ref]$uri)) { throw 'رابط API2 غير صالح.' }
    if ($uri.Scheme -notin @('http','https')) { throw 'Only HTTP or HTTPS is supported.' }
    if ($uri.Scheme -eq 'http' -and $uri.Host -notin @('127.0.0.1','localhost','::1')) {
        throw 'لأسباب أمنية: HTTP مسموح فقط للاتصال المحلي.'
    }
    if ($uri.AbsolutePath.TrimEnd('/') -ne '/api2') { throw 'يجب أن ينتهي الرابط بـ /api2.' }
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
        throw ('فشل طلب القراءة.' + $status + ' ' + $_.Exception.Message)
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

Show-Title
$baseUrl = Read-Host 'Manager API2 URL [http://127.0.0.1:55667/api2]'
if ([string]::IsNullOrWhiteSpace($baseUrl)) { $baseUrl = 'http://127.0.0.1:55667/api2' }
try { $baseUrl = Test-ApiUrl $baseUrl } catch { Write-Host $_ -ForegroundColor Red; Read-Host 'Press Enter to exit'; exit 1 }

$token = Get-SecureToken
if ([string]::IsNullOrWhiteSpace($token)) { Write-Host 'لم يتم إدخال المفتاح.' -ForegroundColor Red; Read-Host 'Press Enter to exit'; exit 1 }

$outFolder = Join-Path $PSScriptRoot 'Manager-API2-Exports'
New-Item -ItemType Directory -Path $outFolder -Force | Out-Null
$runStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$manifest = New-Object System.Collections.Generic.List[object]

# Only business-data GET collections. Deliberately excludes access-tokens and all write methods.
$groups = [ordered]@{
    'البيانات الأساسية' = @('/chart-of-accounts','/customers','/suppliers','/inventory-items','/non-inventory-items','/employees','/divisions','/bank-and-cash-accounts','/exchange-rates','/custom-inventory-locations')
    'المبيعات والمقبوضات' = @('/sales-invoices','/sales-invoice-lines','/sales-invoice-footers','/receipts','/receipt-lines','/receipt-footers','/credit-notes','/credit-note-lines','/debit-notes','/debit-note-lines','/delivery-notes','/delivery-note-lines')
    'المشتريات والمدفوعات' = @('/purchase-invoices','/purchase-invoice-lines','/purchase-invoice-footers','/payments','/payment-lines','/payment-footers','/goods-receipts','/goods-receipt-lines','/goods-receipt-footers')
    'الحسابات والمخزون والتصنيع' = @('/journal-entries','/journal-entry-lines','/journal-entry-footers','/inventory-item-transactions','/inventory-transfers','/inventory-transfer-lines','/inventory-write-offs','/inventory-write-off-costs','/production-orders','/production-order-costs','/fixed-assets','/depreciation-entries')
}
try {
    Write-Host (U '\u062c\u0627\u0631\u064a \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0648\u0642\u0631\u0627\u0621\u0629 \u0645\u062e\u0637\u0637 API2...') -ForegroundColor Yellow
    $schema = Invoke-ManagerGet -url $baseUrl -token $token
    if (-not $schema.paths) { throw 'الاستجابة لا تحتوي على OpenAPI paths؛ تأكد من رابط API2.' }
    $schemaFile = Join-Path $outFolder ("api2-schema-$runStamp.json")
    Save-Json $schema $schemaFile
    Write-Host ('تم الاتصال. مخطط API2: ' + $schemaFile) -ForegroundColor Green

    $selected = New-Object System.Collections.Generic.List[string]
    $i = 1
    Write-Host ''
    Write-Host 'اختر مجموعات البيانات المطلوب تصديرها:' -ForegroundColor Cyan
    foreach ($g in $groups.Keys) { Write-Host ("  {0}) {1} ({2} مسار)" -f $i,$g,$groups[$g].Count); $i++ }
    Write-Host '  A) كل المجموعات'
    Write-Host '  Q) خروج بدون تصدير'
    $choice = (Read-Host 'اكتب رقم المجموعة أو A').Trim()
    if ($choice -match '^[Qq]$') { Write-Host 'تم الإلغاء دون تصدير.'; exit 0 }
    if ($choice -match '^[Aa]$') {
        foreach ($g in $groups.Keys) { foreach ($p in $groups[$g]) { $selected.Add($p) } }
    } elseif ($choice -match '^[1-4]$') {
        $groupName = @($groups.Keys)[$([int]$choice - 1)]
        foreach ($p in $groups[$groupName]) { $selected.Add($p) }
    } else { throw 'اختيار غير صحيح.' }

    $pageSize = 200
    $totalRecords = 0
    $successCount = 0
    foreach ($route in $selected) {
        $pathProperty = $schema.paths.PSObject.Properties[$route]
        if (-not $pathProperty -or -not $pathProperty.Value.get) {
            Write-Host ("تخطي (غير متاح في إصدارك): " + $route) -ForegroundColor DarkYellow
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
                if ($supportsPaging) { $query += 'pageSize=' + $pageSize; $query += 'skip=' + $offset }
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
                if ($pages -ge 1000) { throw 'تم إيقاف التصفح الوقائي بعد 1000 صفحة.' }
            } while ($true)

            $safe = $route.Trim('/') -replace '[^A-Za-z0-9._-]+','_'
            $file = Join-Path $outFolder ($safe + '-' + $runStamp + '.json')
            if ($collectionResponse) { Save-Json $allRecords.ToArray() $file; $count = $allRecords.Count }
            else { Save-Json $rawSingle $file; $count = -1 }
            if ($count -ge 0) { $totalRecords += $count }
            $successCount++
            $manifest.Add([pscustomobject]@{ path=$route; status='exported'; records=$count; pages=$pages; file=[IO.Path]::GetFileName($file) })
            $countText = if ($count -ge 0) { [string]$count } else { 'استجابة محفوظة (شكل غير معروف)' }
            Write-Host ("نجح {0} | سجلات: {1} | صفحات: {2}" -f $route,$countText,$pages) -ForegroundColor Green
        } catch {
            $manifest.Add([pscustomobject]@{ path=$route; status='error'; records=0; pages=$pages; file=''; error=$_.Exception.Message })
            Write-Host ("فشل {0}: {1}" -f $route,$_.Exception.Message) -ForegroundColor Red
        }
    }
    $manifestFile = Join-Path $outFolder ("export-manifest-$runStamp.json")
    Save-Json $manifest.ToArray() $manifestFile
    Write-Host ''
    Write-Host 'انتهى التصدير.' -ForegroundColor Cyan
    Write-Host ("المسارات الناجحة: {0} | إجمالي السجلات: {1}" -f $successCount,$totalRecords) -ForegroundColor Green
    Write-Host ('مجلد النتائج: ' + $outFolder) -ForegroundColor Green
    Write-Host ('ملف الملخص: ' + $manifestFile) -ForegroundColor Green
} catch {
    Write-Host ('حدث خطأ: ' + $_.Exception.Message) -ForegroundColor Red
} finally {
    $token = $null
    [GC]::Collect()
}
Write-Host ''
Read-Host 'اضغط Enter للإغلاق'
