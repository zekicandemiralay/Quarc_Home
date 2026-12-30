# Starts Quarc Lights. The first time it also makes the Python environment,
# outside this (synced) folder.
#   .\run.ps1                 the show and its control page
#   .\run.ps1 setup           find the bulb (once)
#   .\run.ps1 analyze         prepare the whole music library ahead of time
#   .\run.ps1 measure         measure the delays with camera and microphone
#   .\run.ps1 restore         give the bulb its own light back
$ErrorActionPreference = "Stop"
$venv = Join-Path $env:LOCALAPPDATA "QuarcHome\venv"
$python = Join-Path $venv "Scripts\python.exe"

if (-not (Test-Path $python)) {
    Write-Host "Setting up Python in $venv (a few minutes, once)..."
    py -3.12 -m venv $venv
    if ($LASTEXITCODE) { throw "Python 3.12 is needed (python.org)." }
    & $python -m pip install --quiet --upgrade pip
    & $python -m pip install --quiet -r (Join-Path $PSScriptRoot "requirements.txt")
    if ($LASTEXITCODE) { Remove-Item -Recurse -Force $venv; throw "Installing the libraries failed." }
}

$env:PYTHONDONTWRITEBYTECODE = "1"
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONPATH = $PSScriptRoot
$command = @(if ($args.Count) { $args } else { "run" })  # @() keeps one word from being split into letters
& $python -m quarclights @command
