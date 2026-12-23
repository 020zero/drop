# Runs the backend tests. Files are independent, so they run side by side.
$ErrorActionPreference = 'Stop'
$backend = Join-Path (Split-Path $PSScriptRoot) 'backend'
$python = Join-Path (Split-Path $PSScriptRoot) '.venv\Scripts\python.exe'
$packages = Join-Path (Split-Path $PSScriptRoot) '.venv\Lib\site-packages'
if (-not (Test-Path "$packages\pytest") -or -not (Test-Path "$packages\httpx")) { & $python -m pip install --quiet --disable-pip-version-check -r (Join-Path $backend 'requirements-dev.txt') }
$runs = Get-ChildItem (Join-Path $backend 'tests\test_*.py') | ForEach-Object {
    $log = New-TemporaryFile
    $process = Start-Process $python -ArgumentList '-m', 'pytest', "tests/$($_.Name)", '--tb=short' `
        -WorkingDirectory $backend -NoNewWindow -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
    $null = $process.Handle  # keeps ExitCode readable after exit
    [pscustomobject]@{ Name = $_.BaseName; Process = $process; Log = $log }
}
$failed = $false
foreach ($run in $runs) {
    $run.Process.WaitForExit()
    if ($run.Process.ExitCode -ne 0) { $failed = $true; Get-Content $run.Log }
    '{0,-18} {1}' -f $run.Name, (Get-Content $run.Log -Tail 1)
    Remove-Item $run.Log, "$($run.Log).err" -ErrorAction SilentlyContinue
}
if ($failed) { exit 1 }
