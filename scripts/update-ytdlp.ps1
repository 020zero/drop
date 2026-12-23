# Updates yt-dlp, which is the usual fix when a site stops working. Restart DROP afterwards.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
# The portable version brings its own Python in runtime.
$python = '.venv\Scripts\python.exe', 'runtime\python.exe' | ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
& $python -m pip install --upgrade --quiet --disable-pip-version-check 'yt-dlp[default]'
if ($LASTEXITCODE -ne 0) { throw 'The update failed.' }
$version = & $python -c "from importlib.metadata import version; print(version('yt-dlp'))"
$file = Join-Path $root 'backend\requirements.txt'
$text = [IO.File]::ReadAllText($file) -replace 'yt-dlp\[default\]==\S+', "yt-dlp[default]==$version"
[IO.File]::WriteAllText($file, $text)
Write-Host "yt-dlp is now $version. Restart DROP to use it." -ForegroundColor Green
