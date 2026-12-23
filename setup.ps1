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
# The checksums are written down here, so a changed file is noticed even when the download site itself was changed.
$NodeVersion = 'v24.19.0'
$NodeHash = '57f71ab3652e797d84acddc79c81cc9ff1c6ddb2a1974cdb83f00fee9bff4c73'
$FfmpegVersion = '9.1'
$FfmpegHash = 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
$Portable = Test-Path (Join-Path $Root 'runtime\python.exe')

function Write-Step($Text) { Write-Host "`n  $Text" -ForegroundColor White }
function Write-Ok($Text)   { Write-Host "    ok  $Text" -ForegroundColor Green }

# Tries every address in turn, twice.
function Get-VerifiedZip([string[]]$Urls, $ExpectedHash, $Destination) {
    $staging = Join-Path $Tools ('staging-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force $staging | Out-Null
    try {
        $zip = Join-Path $staging 'archive.zip'
        $problem = $null
        foreach ($url in $Urls + $Urls) {
            Write-Host "    downloading $url"
            try {
                Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
                $actual = (Get-FileHash $zip -Algorithm SHA256).Hash
                $problem = if ($actual -ne $ExpectedHash) { "the file is not the expected one (checksum $actual)" }
            } catch { $problem = $_.Exception.Message }
            if (-not $problem) { break }
            Write-Host "    did not work: $problem" -ForegroundColor Yellow
            Start-Sleep -Seconds 3
        }
        if ($problem) { throw "The download failed: $problem. Check your internet connection and start again." }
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
    $name = "ffmpeg-$FfmpegVersion-essentials_build.zip"
    Get-VerifiedZip @("https://github.com/GyanD/codexffmpeg/releases/download/$FfmpegVersion/$name", "https://www.gyan.dev/ffmpeg/builds/packages/$name") $FfmpegHash $ffmpegDir
    Write-Ok 'installed to .tools\ffmpeg'
}

Write-Step 'Node.js'
$nodeDir = Join-Path $Tools 'node'
if (Test-Path (Join-Path $nodeDir 'node.exe')) {
    Write-Ok 'already in .tools'
} else {
    Get-VerifiedZip "https://nodejs.org/dist/$NodeVersion/node-$NodeVersion-win-x64.zip" $NodeHash $nodeDir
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
