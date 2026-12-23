# Starts DROP on http://localhost:8000 and opens it in the browser. Ctrl+C stops it.
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$parts = 'web\out\index.html', '.tools\node\node.exe' | ForEach-Object { Test-Path (Join-Path $PSScriptRoot $_) }
$python = '.venv\Scripts\python.exe', 'runtime\python.exe' | ForEach-Object { Join-Path $PSScriptRoot $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $python -or $parts -contains $false) {
    Write-Host '  First run: setting up DROP. This takes a few minutes.' -ForegroundColor White
    & (Join-Path $PSScriptRoot 'setup.ps1')
    if (-not $python) { $python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe' }
}
$port = $env:DROP_PORT
$envFile = Join-Path $PSScriptRoot '.env'
if (-not $port -and (Test-Path $envFile)) {
    $line = Get-Content $envFile | Where-Object { $_ -match '^\s*DROP_PORT\s*=\s*(\d+)' } | Select-Object -First 1
    if ($line -match '(\d+)\s*$') { $port = $Matches[1] }
}
if (-not $port) { $port = 8000 }
$url = "http://localhost:$port"

if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
    Write-Host "  Port $port is already in use. If DROP is running, open $url. Otherwise set DROP_PORT in .env." -ForegroundColor Yellow
    exit 1
}
if (-not $NoBrowser) {
    # Open the page as soon as the server answers, without holding up the server itself.
    $wait = "for (`$i = 0; `$i -lt 60; `$i++) { try { Invoke-WebRequest '$url/api/health' -UseBasicParsing | Out-Null; Start-Process '$url'; break } catch { Start-Sleep -Milliseconds 500 } }"
    Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', $wait
}
Write-Host "`n  drop. is running at $url" -ForegroundColor Green
Write-Host "  Press Ctrl+C to stop.`n"
& $python (Join-Path $PSScriptRoot 'backend\run.py')
