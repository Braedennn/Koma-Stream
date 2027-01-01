param([switch]$PackageOnly)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (!$env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = Join-Path $env:LOCALAPPDATA "KomaRustBuild" }
$env:CARGO_PROFILE_RELEASE_LTO = "false"
$env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "16"
$env:CARGO_PROFILE_RELEASE_OPT_LEVEL = "2"
$env:KOMA_ICON_RES = Join-Path $PSScriptRoot "target\koma.res"
New-Item -ItemType Directory -Force target,dist | Out-Null
$rc = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\rc.exe" | Sort-Object FullName -Descending | Select-Object -First 1
& $rc.FullName /nologo "/fo$env:KOMA_ICON_RES" koma.rc
if ($LASTEXITCODE) { throw "Icon compilation failed" }
if (!$PackageOnly) {
    & cargo build -j 3 --release --locked
    if ($LASTEXITCODE) { throw "Rust compilation failed" }
    & node ..\tools\stage-runtime.mjs
    if ($LASTEXITCODE) { throw "Runtime staging failed" }
}
if (!(Test-Path target\ffmpeg.exe) -or !(Test-Path target\ffmpeg-LICENSE.txt)) { throw "Build ffmpeg.exe with tools/build-ffmpeg.sh and put it, with its license file, in rust\target" }
$webview = Join-Path $PSScriptRoot "target\WebView2Setup.exe"
if (!(Test-Path $webview)) {
    Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $webview -UseBasicParsing
}
$sig = Get-AuthenticodeSignature $webview
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike 'CN=Microsoft Corporation,*') { throw "Invalid WebView2 bootstrapper" }
& node ..\tools\public-auth.mjs write target\auth.json
if ($LASTEXITCODE) { throw "AniList exchange preflight failed" }
$exe = Join-Path $env:CARGO_TARGET_DIR 'release\koma.exe'
$node = (Get-Command node.exe).Source
& "C:\Program Files (x86)\NSIS\makensis.exe" /V2 "/DAPP_EXE=$exe" "/DNODE_EXE=$node" installer.nsi
if ($LASTEXITCODE) { throw "NSIS failed" }
Get-FileHash dist\Koma-Setup-x64.exe
