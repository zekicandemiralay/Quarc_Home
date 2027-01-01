# Builds the Windows installer, Quarc-Rover-Setup-<version>.exe: the app as it is
# committed, Node.js, the starter and an uninstaller. Needs Node.js and NSIS; the
# C# compiler is part of Windows. What it makes stays outside the repository.
#   powershell -ExecutionPolicy Bypass -File game\windows\build.ps1 -Version 1.1.0
param(
  [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
  [string]$Out = (Join-Path $env:LOCALAPPDATA 'QuarcBuild\rover-windows')
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$files = Join-Path $Out 'files'
if (Test-Path $files) { Remove-Item -Recurse -Force $files }
New-Item -ItemType Directory -Force "$files\app", "$files\node" | Out-Null

function Invoke-Tool($name) {
  & $name @args
  if ($LASTEXITCODE) { throw "$name failed ($LASTEXITCODE)" }
}

# The same files as the zip of the release.
Push-Location $repo
try {
  Invoke-Tool git -c core.autocrlf=false archive --format=tar -o "$Out\app.tar" HEAD game vacuum.mjs vacuum-setup.mjs light.mjs package.json `
    ':!game/*.test.mjs' ':!game/testing.mjs' ':!game/CLAUDE.md' ':!game/windows' ':!game/android' ':!game/make-shortcut.ps1'
} finally { Pop-Location }
Invoke-Tool "$env:SystemRoot\System32\tar.exe" -xf "$Out\app.tar" -C "$files\app"

$node = (Get-Command node).Source
Copy-Item $node "$files\node\node.exe"
$license = Join-Path (Split-Path $node) 'LICENSE'
if (Test-Path $license) { Copy-Item $license "$files\node\LICENSE" }
else { Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/nodejs/node/$(& $node -v)/LICENSE" -OutFile "$files\node\LICENSE" }

$about = Join-Path $Out 'about.cs'
@"
using System.Reflection;
[assembly: AssemblyTitle("Quarc Rover")]
[assembly: AssemblyProduct("Quarc Rover")]
[assembly: AssemblyCompany("QuarcNet")]
[assembly: AssemblyVersion("$Version.0")]
"@ | Out-File -Encoding utf8 $about
Invoke-Tool "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /target:winexe /optimize "/win32icon:$PSScriptRoot\..\web\icon.ico" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$files\Quarc Rover.exe" "$PSScriptRoot\Rover.cs" $about

Copy-Item "$PSScriptRoot\side.bmp" $files
$nsis = @((Get-Command makensis -ErrorAction SilentlyContinue).Source, "${env:ProgramFiles(x86)}\NSIS\makensis.exe", "$env:LOCALAPPDATA\tauri\NSIS\makensis.exe") |
  Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $nsis) { throw 'NSIS is missing: https://nsis.sourceforge.io' }
$setup = Join-Path $Out "Quarc-Rover-Setup-$Version.exe"
Invoke-Tool $nsis /V2 /INPUTCHARSET UTF8 "/DVERSION=$Version" "/DFILES=$files" "/DOUT=$setup" "$PSScriptRoot\setup.nsi"
"$setup ($([math]::Round((Get-Item $setup).Length / 1MB, 1)) MB)"
