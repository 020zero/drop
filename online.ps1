# Runs DROP in the background, without windows that can be closed by accident: the public link and the private copy.
# Nothing is installed and nothing starts with Windows. offline.bat stops both.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$logs = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force $logs | Out-Null
# Cloudflare sometimes removes a temporary address, for example after the computer slept. Then only a new one helps.
$tunnelLog = Join-Path $root 'data\public\tunnel.log'
$last = if (Test-Path $tunnelLog) { Select-String -Path $tunnelLog -Pattern 'Registered tunnel connection|Tunnel not found' | Select-Object -Last 1 }
if ($last -and $last.Line -match 'Tunnel not found') {
    Write-Host '  Cloudflare has removed the old address. Getting a new one.'
    & (Join-Path $root 'offline.ps1') | Out-Null
    Remove-Item $tunnelLog
    Start-Sleep -Seconds 2
}
$hidden = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
foreach ($part in @{ Name = 'share'; Port = 8080; Options = '' }, @{ Name = 'start'; Port = 8000; Options = ' -NoBrowser' }) {
    if (Get-NetTCPConnection -LocalPort $part.Port -State Listen -ErrorAction SilentlyContinue) { continue }
    $script = Join-Path $root "$($part.Name).ps1"
    $log = Join-Path $logs "$($part.Name).log"
    # A tunnel that was kept by offline.ps1 -KeepLink still holds the log of its first start.
    try { [IO.File]::Open($log, 'Create', 'Write').Close() } catch [IO.IOException] { $log = Join-Path $logs "$($part.Name)-$(Get-Date -Format yyyyMMdd-HHmmss).log" }
    $command = "cmd.exe /c `"powershell -NoProfile -ExecutionPolicy Bypass -File `"$script`"$($part.Options) > `"$log`" 2>&1`""
    # Windows itself starts the program, so it does not end together with whatever opened this file.
    $made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $command; CurrentDirectory = $root; ProcessStartupInformation = $hidden }
    if ($made.ReturnValue) { throw "Windows could not start $script (code $($made.ReturnValue))." }
}
Write-Host '  Starting DROP'
$up = $false
for ($i = 0; $i -lt 180 -and -not $up; $i++) {
    Start-Sleep -Milliseconds 500
    $up = [bool](Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue)
}
$found = if (Test-Path $tunnelLog) { Select-String -Path $tunnelLog -Pattern 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' | Select-Object -First 1 }
if (-not $up -or -not $found) { throw "DROP did not go online. Details are in $logs" }
Write-Host "`n  Public link:   $($found.Matches[0].Value)" -ForegroundColor Green
Write-Host '  Private copy:  http://localhost:8000'
Write-Host "`n  You can close this window. DROP keeps running until you open offline.bat or the computer sleeps or shuts down.`n"
