# Gives DROP a temporary public web address through Cloudflare. Ctrl+C takes it offline again.
# Visitors use a separate copy with its own data, so they never see your downloads. See docs/HOSTING.md.
param([int]$Port = 8080)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$python = '.venv\Scripts\python.exe', 'runtime\python.exe' | ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $python -or -not (Test-Path (Join-Path $root '.tools\node\node.exe'))) {
    & (Join-Path $root 'setup.ps1')
    if (-not $python) { $python = Join-Path $root '.venv\Scripts\python.exe' }
}
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    Write-Host "  Port $Port is in use. DROP may already be shared. Otherwise try: .\share.bat -Port 8090" -ForegroundColor Yellow
    exit 1
}

# -- Cloudflare's tunnel program, checked against a known fingerprint
$tunnelExe = Join-Path $root '.tools\cloudflared\cloudflared.exe'
$version, $sha = '2026.12.2', '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'
if (-not (Test-Path $tunnelExe)) {
    Write-Host '  Downloading the tunnel program (56 MB)'
    New-Item -ItemType Directory -Force (Split-Path $tunnelExe) | Out-Null
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest "https://github.com/cloudflare/cloudflared/releases/download/$version/cloudflared-windows-amd64.exe" -OutFile "$tunnelExe.part" -UseBasicParsing
    if ((Get-FileHash "$tunnelExe.part" -Algorithm SHA256).Hash -ne $sha) { Remove-Item "$tunnelExe.part"; throw 'The tunnel program does not match its fingerprint.' }
    Move-Item "$tunnelExe.part" $tunnelExe
}

# -- The interface for visitors, rebuilt when its source changed. The portable version has it ready, without the source.
$web = Join-Path $root 'web'
$page = Join-Path $web 'out-public\index.html'
$newest = Get-ChildItem (Join-Path $web 'app'), (Join-Path $web 'components'), (Join-Path $web 'lib') -Recurse -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
if ($newest -and (-not (Test-Path $page) -or (Get-Item $page).LastWriteTime -lt $newest.LastWriteTime)) {
    Write-Host '  Building the page for visitors'
    $env:PATH = "$(Join-Path $root '.tools\node');$env:PATH"
    $env:NEXT_PUBLIC_DROP_HOSTED = '1'
    $env:DROP_OUT_DIR = 'out-public'
    Push-Location $web
    try { & npm.cmd run build | Out-Null; if ($LASTEXITCODE) { throw 'Building the page failed.' } } finally { Pop-Location }
}

$data = Join-Path $root 'data\public'
New-Item -ItemType Directory -Force $data | Out-Null
$log = Join-Path $data 'tunnel.log'
# A tunnel that outlived the last run still has its address, so the link people already have keeps working.
$running = Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.ExecutablePath -eq $tunnelExe -and $_.CommandLine -match "127\.0\.0\.1:$Port\b" } | Select-Object -First 1
$last = if (Test-Path $log) { Select-String -Path $log -Pattern 'Registered tunnel connection|Tunnel not found' | Select-Object -Last 1 }
if ($running -and $last -and $last.Line -match 'Tunnel not found') { Stop-Process -Id $running.ProcessId -Force; Start-Sleep 1; $running = $null }  # Cloudflare removed this address
$tunnel = if ($running -and $last) { Get-Process -Id $running.ProcessId -ErrorAction SilentlyContinue }
if (-not $tunnel) {
    Remove-Item $log -ErrorAction SilentlyContinue
    $tunnel = Start-Process $tunnelExe -ArgumentList 'tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$Port" -WindowStyle Hidden -PassThru -RedirectStandardError $log
}
try {
    $address = $null
    for ($i = 0; $i -lt 60 -and -not $address -and -not $tunnel.HasExited; $i++) {
        Start-Sleep -Milliseconds 500
        $found = Select-String -Path $log -Pattern 'https://([a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com)' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) { $address = $found.Matches[0].Groups[1].Value }
    }
    if (-not $address) { throw "Cloudflare did not give out an address. Details are in $log" }

    $env:DROP_PUBLIC = '1'
    $env:DROP_BEHIND_PROXY = '1'
    $env:DROP_ALLOWED_HOSTS = $address
    $env:DROP_PORT = "$Port"
    $env:DROP_BIND = '127.0.0.1'
    $env:DROP_DATA_DIR = $data
    $env:DROP_WEB_DIR = Join-Path $web 'out-public'
    Write-Host "`n  drop. is online at https://$address" -ForegroundColor Green
    Write-Host '  Anyone with this address can use it until you press Ctrl+C or turn off the computer.'
    Write-Host "  It can take a minute before the address works everywhere.`n"
    & $python (Join-Path $root 'backend\run.py')
} finally {
    if (-not $tunnel.HasExited) { Stop-Process -Id $tunnel.Id -Force }
}
