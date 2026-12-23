# Stops DROP: the public link and the private copy. -KeepLink leaves the tunnel, so online.bat gets the same address back.
param([switch]$KeepLink)
$scripts = 'share.ps1', 'start.ps1' | ForEach-Object { [regex]::Escape((Join-Path $PSScriptRoot $_)) }
$tunnelExe = Join-Path $PSScriptRoot '.tools\cloudflared\cloudflared.exe'
$all = Get-CimInstance Win32_Process
$tunnels = $all | Where-Object { $_.ExecutablePath -eq $tunnelExe }
$servers = $all | Where-Object { $_.Name -eq 'python.exe' -and $_.CommandLine -match [regex]::Escape((Join-Path $PSScriptRoot 'backend\run.py')) }
$runners = $all | Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -match ($scripts -join '|') }
# The runner goes first: when only the server ends, it closes the tunnel as well.
foreach ($process in @($runners) + @($servers)) { if ($process) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue } }
if (-not $KeepLink) { foreach ($process in $tunnels) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue } }
Write-Host '  DROP is offline.'
