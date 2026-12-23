# Interface with hot reload on http://localhost:3000, API on port 8000. Ctrl+C stops both.
$root = Split-Path $PSScriptRoot
$env:Path = "$root\.tools\node;$env:Path"
$env:DROP_ALLOWED_ORIGINS = 'http://localhost:3000'
$env:NEXT_TELEMETRY_DISABLED = '1'
$api = Start-Process "$root\.venv\Scripts\python.exe" -ArgumentList "`"$root\backend\run.py`"" -NoNewWindow -PassThru
Push-Location "$root\web"
try { npm run dev } finally { Pop-Location; Stop-Process -Id $api.Id -ErrorAction SilentlyContinue }
