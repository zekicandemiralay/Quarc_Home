# Builds the watch app.
#   .\watch\build.ps1                  compile
#   .\watch\build.ps1 -Release         the build to copy to the watch
#   .\watch\build.ps1 -Run [-Local]    compile and run in the simulator
#   .\watch\build.ps1 -Test            compile and run the unit tests in the simulator
# -Local talks to watch\dev\fake-home.mjs on this PC instead of the real server.
# -Run and -Test stay attached to show the app's output; Ctrl+C to stop.
param([switch] $Release, [switch] $Local, [switch] $Run, [switch] $Test)
$ErrorActionPreference = 'Stop'
$device = 'venu2'

# Outside Proton Drive on purpose: it turns build files into conflict copies.
$outDir = Join-Path $env:LOCALAPPDATA 'QuarcHome\build'
# The signing key stays outside every repo. Updates must be signed with the same one.
$key = Join-Path $PSScriptRoot '..\..\..\Quarcnet_keys\garmin\developer_key.der'

$java = @($env:JAVA_HOME, 'C:\Program Files\Android\Android Studio\jbr') |
    Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) } | Select-Object -First 1
if (-not $java) { throw 'Java not found. Set JAVA_HOME.' }
$cfg = Join-Path $env:APPDATA 'Garmin\ConnectIQ\current-sdk.cfg'
if (-not (Test-Path $cfg)) { throw 'Connect IQ SDK not found. Install it with the Garmin SDK Manager.' }
$sdk = (Get-Content $cfg -Raw).Trim().TrimEnd('\')
if (-not (Test-Path $key)) { throw "Developer key missing: $key" }
if (-not (Test-Path (Join-Path $PSScriptRoot 'source\Secrets.mc'))) {
    throw 'watch\source\Secrets.mc is missing: copy Secrets.mc.example and put the watch token in it.'
}

New-Item -ItemType Directory -Force $outDir | Out-Null
$jungle = Join-Path $PSScriptRoot $(if ($Local) { 'local.jungle' } else { 'monkey.jungle' })
$suffix = if ($Local) { '-local' } else { '' }
if ($Test) { $suffix += '-test' }
$prg = Join-Path $outDir "quarc-home-$device$suffix.prg"

# Started directly, not through monkeyc.bat: that asks for 1 GB up front and
# fails when Windows is short of memory.
$compilerArgs = @(
    '-Xms128m', "-XX:ErrorFile=$outDir\hs_err_pid%p.log",
    '-Dfile.encoding=UTF-8', '-Dapple.awt.UIElement=true',
    '-cp', "$sdk\bin\monkeybrains.jar", 'com.garmin.monkeybrains.Monkeybrains',
    '-f', $jungle, '-d', $device, '-o', $prg, '-y', $key, '-w', '-l', '2')
if ($Release) { $compilerArgs += '-r' }
if ($Test) { $compilerArgs += '--unit-test' }
& "$java\bin\java.exe" @compilerArgs
if ($LASTEXITCODE -ne 0) { throw "Build failed (exit code $LASTEXITCODE)" }
Write-Host "Built: $prg"

if (-not ($Run -or $Test)) { return }
if (-not (Get-Process simulator -ErrorAction SilentlyContinue)) {
    & "$sdk\bin\connectiq.bat"
    Start-Sleep -Seconds 5
}
# monkeydo.bat expects java on PATH.
$env:Path = "$java\bin;$env:Path"
$testFlag = @(if ($Test) { '/t' })
& "$sdk\bin\monkeydo.bat" $prg $device @testFlag
if ($LASTEXITCODE -ne 0) { throw "monkeydo failed (exit code $LASTEXITCODE)" }
