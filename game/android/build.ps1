# Builds and signs the Android app, Quarc-Rover-<version>.apk. Needs the Android SDK
# and the key, which is not in the repository (-Key says where). What it makes stays
# outside the repository.
#   powershell -ExecutionPolicy Bypass -File game\android\build.ps1 -Version 1.1.0
# -Publish puts the apk on the branch "release-files", where the release takes it from:
# the key never leaves this computer, so GitHub cannot sign one itself. Do it before
# pushing the tag. The branch has one commit only, replaced each time.
param(
  [Parameter(Mandatory)][ValidatePattern('^\d+\.\d{1,2}\.\d{1,2}$')][string]$Version,
  [string]$Out = (Join-Path $env:LOCALAPPDATA 'QuarcBuild\rover-android'),
  [string]$Key,
  [switch]$DebugBuild,
  # The processors to build for: phones. An emulator also takes x86_64.
  [string]$Abis = 'arm64-v8a,armeabi-v7a',
  [switch]$Publish,
  [string[]]$Gradle = @()  # more for Gradle, such as --offline
)
$ErrorActionPreference = 'Stop'
if (-not $Key) { $Key = Join-Path $PSScriptRoot '..\..\..\..\Quarcnet_keys\rover' }

function Invoke-Tool($name) {
  & $name @args
  if ($LASTEXITCODE) { throw "$name failed ($LASTEXITCODE)" }
}

if (-not $env:JAVA_HOME) { $env:JAVA_HOME = "$env:ProgramFiles\Android\Android Studio\jbr" }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
$env:ROVER_VERSION = $Version
$env:ROVER_BUILD = Join-Path $Out 'build'
$env:ROVER_ABIS = $Abis
New-Item -ItemType Directory -Force $Out | Out-Null

# Node.js for Android, which runs the program on the phone: fetched once, and only
# this very download is taken.
$node = '18.20.4'
$nodeDir = Join-Path $env:LOCALAPPDATA "QuarcBuild\nodejs-mobile\$node"
$zip = Join-Path $nodeDir 'android.zip'
$files = Join-Path $nodeDir 'files'
New-Item -ItemType Directory -Force $nodeDir | Out-Null
$ProgressPreference = 'SilentlyContinue'
if (-not (Test-Path $zip)) {
  Invoke-WebRequest "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v$node/nodejs-mobile-v$node-android.zip" -OutFile "$zip.part" -UseBasicParsing
  Move-Item "$zip.part" $zip
}
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne 'bd7321eaa1a7602fbe0bb87302df2d79d87835cf4363fbdd17c350dbb485c2af') { throw "$zip is not the expected download" }
if (-not (Test-Path (Join-Path $files 'bin'))) { Expand-Archive $zip $files }
$license = Join-Path $files 'LICENSE'
if (-not (Test-Path $license)) { Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/v$node/LICENSE" -OutFile $license -UseBasicParsing }
$env:ROVER_NODE = $files
$kind = if ($DebugBuild) { 'debug' } else { 'release' }
if (-not $DebugBuild) {
  $env:ROVER_KEYSTORE = (Resolve-Path (Join-Path $Key 'quarc-rover.keystore')).Path
  $env:ROVER_KEYSTORE_PASSWORD = (Get-Content -Raw (Join-Path $Key 'keystore-password.txt')).Trim()
}
try {
  Push-Location $PSScriptRoot
  Invoke-Tool .\gradlew.bat "assemble$kind" --no-daemon @Gradle --project-cache-dir "$Out\cache" --console=plain -q
} finally {
  Pop-Location
  $env:ROVER_KEYSTORE_PASSWORD = $null
}
$apk = Join-Path $Out "Quarc-Rover-$Version$(if ($DebugBuild) { '-debug' }).apk"
Copy-Item "$env:ROVER_BUILD\outputs\apk\$kind\app-$kind.apk" $apk
$tools = Get-ChildItem "$env:ANDROID_HOME\build-tools" -Directory | Sort-Object { [version]($_.Name -replace '-.*') } | Select-Object -Last 1
Invoke-Tool "$($tools.FullName)\apksigner.bat" verify --print-certs $apk
"$apk ($([math]::Round((Get-Item $apk).Length / 1MB, 1)) MB)"

if ($Publish -and -not $DebugBuild) {
  # One commit without parents, made beside the working folder, which stays as it is.
  $blob = Invoke-Tool git -C $PSScriptRoot hash-object -w --no-filters $apk
  $env:GIT_INDEX_FILE = Join-Path $Out 'release-files.index'
  try {
    if (Test-Path $env:GIT_INDEX_FILE) { Remove-Item $env:GIT_INDEX_FILE }
    Invoke-Tool git -C $PSScriptRoot update-index --add --cacheinfo "100644,$blob,Quarc-Rover-$Version.apk"
    $tree = Invoke-Tool git -C $PSScriptRoot write-tree
  } finally { $env:GIT_INDEX_FILE = $null }
  $commit = Invoke-Tool git -C $PSScriptRoot commit-tree $tree -m "The signed Android app $Version, for the release"
  Invoke-Tool git -C $PSScriptRoot push --force origin "${commit}:refs/heads/release-files"
}
