# Puts "Quarc Rover" on the desktop: a double click starts the app (its program
# minimised in the task bar) and opens it in a window of its own, with phone
# access on the home Wi-Fi. A second double click just opens the window again.
#   powershell -ExecutionPolicy Bypass -File game\make-shortcut.ps1
$ErrorActionPreference = 'Stop'
$node = (Get-Command node).Source
$link = (New-Object -ComObject WScript.Shell).CreateShortcut(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Quarc Rover.lnk'))
$link.TargetPath = $node
$link.Arguments = "`"$(Join-Path $PSScriptRoot 'play.mjs')`" --app --phone"
$link.WorkingDirectory = Split-Path -Parent $PSScriptRoot
$link.IconLocation = Join-Path $PSScriptRoot 'web\icon.ico'
$link.WindowStyle = 7  # minimised
$link.Description = 'The robot vacuum'
$link.Save()
"Quarc Rover is on the desktop."
