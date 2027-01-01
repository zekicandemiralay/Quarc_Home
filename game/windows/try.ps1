# Tries an installer: installs it into a throwaway folder, starts it with the pretend
# robot on another port, and removes it again. Ends with an error if something is off.
# A desktop shortcut that was there before is put back.
#   powershell -ExecutionPolicy Bypass -File game\windows\try.ps1 -Setup <path of the exe>
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
$work = Join-Path ([IO.Path]::GetTempPath()) 'quarc-rover-try'
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory $work | Out-Null
$dir = "$work\installed"
$port = 4188
$list = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Quarc Rover'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Quarc Rover.lnk'
$desk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Quarc Rover.lnk'
if (Test-Path $list) { throw 'Quarc Rover is installed on this computer already: trying another here would remove it.' }

$script:bad = 0
function Test-That($what, $good) { "$(if ($good) { 'ok  ' } else { 'FAIL' }) $what"; if (-not $good) { $script:bad++ } }
function Get-Page { try { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/" -TimeoutSec 2).StatusCode } catch { 0 } }
function Get-Ours { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$dir\*" }) }
function Wait-Until([scriptblock]$what, $seconds = 20) {
  $end = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $end) { if (& $what) { return $true }; Start-Sleep -Milliseconds 300 }
  $false
}

if (Test-Path $desk) { Copy-Item $desk "$work\before.lnk" }
$data = $env:LOCALAPPDATA
try {
  $p = Start-Process $Setup -ArgumentList '/S', "/D=$dir" -PassThru -Wait
  Test-That 'installs' ($p.ExitCode -eq 0 -and (Test-Path "$dir\Quarc Rover.exe") -and (Test-Path "$dir\node\node.exe") -and (Test-Path "$dir\app\game\play.mjs"))
  Test-That 'is on the desktop, in the start menu and in the list of programs' ((Test-Path $desk) -and (Test-Path $menu) -and (Test-Path $list))

  $env:LOCALAPPDATA = "$work\data"; $env:ROVER_PORT = $port
  foreach ($way in 'from its page', 'by ending the starter') {
    $app = Start-Process "$dir\Quarc Rover.exe" -ArgumentList '--pretend', '--no-open' -PassThru
    Test-That 'starts and serves its page' (Wait-Until { (Get-Page) -eq 200 } 40)
    if ($way -eq 'from its page') {
      $b = Start-Process $Setup -ArgumentList '/S', "/D=$dir" -PassThru -Wait
      Test-That 'is not replaced while it runs' ($b.ExitCode -ne 0 -and (Get-Page) -eq 200)
      $key = Get-Content "$work\data\QuarcHome\game.key"
      Invoke-WebRequest -UseBasicParsing -Method Post -Body '{}' -Headers @{ 'x-key' = $key } "http://127.0.0.1:$port/api/quit" | Out-Null
    } else { Stop-Process -Id $app.Id -Force }
    Test-That "closes $way, and leaves nothing running" (Wait-Until { -not @(Get-Ours).Count })
  }
} finally {
  $env:LOCALAPPDATA = $data
  Get-Ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if (Test-Path "$dir\uninstall.exe") { Start-Process "$dir\uninstall.exe" -ArgumentList '/S' -Wait }
  Test-That 'is removed without a trace' (Wait-Until { -not ((Test-Path $dir) -or (Test-Path $menu) -or (Test-Path $list) -or (Test-Path $desk)) })
  if (Test-Path "$work\before.lnk") { Copy-Item "$work\before.lnk" $desk }
}
Remove-Item -Recurse -Force $work
if ($script:bad) { throw "$($script:bad) did not work" }
