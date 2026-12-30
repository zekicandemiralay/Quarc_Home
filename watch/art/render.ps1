# Renders icon.svg into the watch's launcher icon (70 x 70 on the Venu 2).
# Uses Edge to draw the SVG, then scales it down.
param([int] $Size = 70)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$work = Join-Path $env:TEMP "quarc-home-icon-$PID"
New-Item -ItemType Directory -Force $work | Out-Null
$big = Join-Path $work 'big.png'
$svg = ([Uri](Join-Path $PSScriptRoot 'icon.svg')).AbsoluteUri
# Its own profile, so an open Edge window does not swallow the command.
Start-Process $edge -Wait -ArgumentList '--headless', '--disable-gpu', "--user-data-dir=$work\profile",
    '--default-background-color=00000000', '--window-size=1024,1024', "--screenshot=$big", $svg
if (-not (Test-Path $big)) { throw 'Edge did not write a picture' }

$source = [Drawing.Image]::FromFile($big)
$icon = New-Object Drawing.Bitmap $Size, $Size
$g = [Drawing.Graphics]::FromImage($icon)
$g.InterpolationMode = 'HighQualityBicubic'
$g.PixelOffsetMode = 'HighQuality'
$g.DrawImage($source, 0, 0, $Size, $Size)
$g.Dispose(); $source.Dispose()
$out = Join-Path $PSScriptRoot '..\resources\drawables\launcher_icon.png'
$icon.Save($out, [Drawing.Imaging.ImageFormat]::Png)
$icon.Dispose()
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
Write-Host "Wrote $out"
