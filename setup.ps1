<#
  DROP setup for Windows.
  Everything is installed inside this folder (.tools, .venv, web\node_modules).
  The portable version already has Python and the interface, so it only gets FFmpeg and Node.js.
  Nothing is added to PATH and no administrator rights are needed.
#>
[CmdletBinding()]
param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root  = $PSScriptRoot
$Tools = Join-Path $Root '.tools'
$NodeVersion = 'v24.19.0'
$Portable = Test-Path (Join-Path $Root 'runtime\python.exe')

function Write-Step($Text) { Write-Host "`n  $Text" -ForegroundColor White }
function Write-Ok($Text)   { Write-Host "    ok  $Text" -ForegroundColor Green }

function Get-VerifiedZip($Url, $ExpectedHash, $Destination) {
    $staging = Join-Path $Tools ('staging-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force $staging | Out-Null
    try {
        $zip = Join-Path $staging 'archive.zip'
        Invoke-WebRequest -Uri $Url -OutFile $zip -UseBasicParsing
        $actual = (Get-FileHash $zip -Algorithm SHA256).Hash
        if ($actual -ne $ExpectedHash) {
            throw "Checksum mismatch for $Url. Expected $ExpectedHash, got $actual."
        }
        $out = Join-Path $staging 'x'
        Expand-Archive -Path $zip -DestinationPath $out
        $inner = Get-ChildItem $out -Directory | Select-Object -First 1
        if (Test-Path $Destination) { Remove-Item $Destination -Recurse -Force }
        Move-Item $inner.FullName $Destination
    } finally {
        Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-Checked($Exe, [string[]]$Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Exe exited with code $LASTEXITCODE" }
}

New-Item -ItemType Directory -Force $Tools | Out-Null

if (-not $Portable) {
Write-Step 'Python'
$python = $null
foreach ($candidate in @(@('py', '-3.12'), @('py', '-3.13'), @('py', '-3'), @('python'))) {
    if (-not (Get-Command $candidate[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($candidate | Select-Object -Skip 1)
    try {
        $found = & $candidate[0] @rest -c "import sys; print(sys.executable if sys.version_info >= (3, 11) else '')" 2>$null
    } catch { $found = $null }
    if ($found) { $python = "$found".Trim(); break }
}
if (-not $python) {
    throw 'Python 3.11 or newer was not found. Install it with "winget install Python.Python.3.12", reopen the terminal and run setup again.'
}
Write-Ok $python
}

Write-Step 'FFmpeg'
$ffmpegDir = Join-Path $Tools 'ffmpeg'
if (Test-Path (Join-Path $ffmpegDir 'bin\ffprobe.exe')) {
    Write-Ok 'already in .tools'
} elseif ((Get-Command ffmpeg -ErrorAction SilentlyContinue) -and (Get-Command ffprobe -ErrorAction SilentlyContinue)) {
    Write-Ok "using $((Get-Command ffmpeg).Source)"
} else {
    $url  = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
    Write-Host "    downloading $url"
    $response = Invoke-WebRequest -Uri "$url.sha256" -UseBasicParsing
    $text = $response.Content
    if ($text -is [byte[]]) { $text = [Text.Encoding]::ASCII.GetString($text) }
    Get-VerifiedZip $url ($text.Trim() -split '\s+')[0] $ffmpegDir
    Write-Ok 'installed to .tools\ffmpeg'
}

Write-Step 'Node.js'
$nodeDir = Join-Path $Tools 'node'
if (Test-Path (Join-Path $nodeDir 'node.exe')) {
    Write-Ok 'already in .tools'
} else {
    $name = "node-$NodeVersion-win-x64"
    $base = "https://nodejs.org/dist/$NodeVersion"
    Write-Host "    downloading $base/$name.zip"
    $sums = (Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -UseBasicParsing).Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
    $line = $sums -split "`n" | Where-Object { $_ -match "\s$([regex]::Escape($name))\.zip\s*$" } | Select-Object -First 1
    if (-not $line) { throw "No published checksum for $name.zip" }
    Get-VerifiedZip "$base/$name.zip" ($line.Trim() -split '\s+')[0] $nodeDir
    Write-Ok 'installed to .tools\node'
}

if (-not $Portable) {
Write-Step 'Python packages'
$venvPython = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPython)) { Invoke-Checked $python @('-m', 'venv', (Join-Path $Root '.venv')) }
Invoke-Checked $venvPython @('-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '-r', (Join-Path $Root 'backend\requirements.txt'))
Write-Ok 'installed to .venv'

if (-not $SkipBuild) {
    Write-Step 'Web interface'
    $env:Path = "$nodeDir;$env:Path"
    $env:NEXT_TELEMETRY_DISABLED = '1'
    Push-Location (Join-Path $Root 'web')
    try {
        Invoke-Checked (Join-Path $nodeDir 'npm.cmd') @('ci', '--no-audit', '--no-fund')
        Invoke-Checked (Join-Path $nodeDir 'npm.cmd') @('run', 'build')
    } finally { Pop-Location }
    Write-Ok 'built to web\out'
}
}

Write-Host "`n  Setup finished. Start DROP with start.bat`n" -ForegroundColor Green
