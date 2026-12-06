param(
    [Parameter(Mandatory = $true)]
    [string]$Api2Url
)

$ErrorActionPreference = "Stop"
$scriptPath = Join-Path $PSScriptRoot "manager_api2_readonly.py"

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    throw "Python 3 غير مثبت أو غير موجود في PATH. ثبّت Python 3 ثم أعد المحاولة."
}
if (-not (Test-Path $scriptPath)) {
    throw "لم يتم العثور على manager_api2_readonly.py بجوار هذا الملف."
}

$secureToken = Read-Host "أدخل Manager Access Token (لن يظهر أثناء الكتابة)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try {
    $env:MANAGER_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    python $scriptPath --base-url $Api2Url --discover
    if ($LASTEXITCODE -ne 0) {
        throw "فشل فحص Manager API2. راجع الرسالة أعلاه."
    }
}
finally {
    Remove-Item Env:MANAGER_API_KEY -ErrorAction SilentlyContinue
    if ($bstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    $secureToken = $null
}
