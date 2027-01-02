Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KomaRust"
!define EDGEKEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define MUI_ICON "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
Name "Koma"
OutFile "dist\Koma-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Koma Rust"
RequestExecutionLevel user
SetCompressor /SOLID zlib
BrandingText "Koma"
VIProductVersion "1.16.3.0"
VIAddVersionKey "ProductVersion" "1.16.3"
VIAddVersionKey "ProductName" "Koma"
VIAddVersionKey "FileDescription" "Koma for Windows Setup"
VIAddVersionKey "LegalCopyright" "TotallyNoire"
VIAddVersionKey "FileVersion" "1.16.3"
!define MUI_WELCOMEPAGE_TITLE "Welcome to Koma"
!define MUI_WELCOMEPAGE_TEXT "Setup will install Koma for your Windows account. If Koma is open, Setup closes it.$\r$\n$\r$\nYour saved progress and sign-in will stay on this device."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Koma.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Koma"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Koma may still be running: hidden in the tray, a second copy, or servers left
; behind by a crash. Close only the programs that run from this install folder.
!macro CloseKoma
  System::Call 'kernel32::SetEnvironmentVariable(t "KOMA_DIR", t "$INSTDIR\")'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.Name -in 'Koma.exe','node.exe','python.exe','ffmpeg.exe' -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:KOMA_DIR, 'OrdinalIgnoreCase') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force; Wait-Process -Id $$_.ProcessId -Timeout 10 }"`
  Pop $0
!macroend

; Without a folder page NSIS never checks the disk, and a full one cut node.exe
; short, which left Koma unable to start. Setup unpacks to the temp folder before
; copying, so it needs room for two copies.
!macro NeedSpace PATH
  ${GetRoot} "${PATH}" $3
  ${Do}
    ${DriveSpace} "$3\" "/D=F /S=M" $4
    ${If} $4 >= $2
      ${ExitDo}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Koma needs $2 MB of free space on drive $3 to install, but only $4 MB is free.$\r$\n$\r$\nFree up some space and choose Retry. Nothing has been changed yet." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
!macroend

; Windows has crashed Setup while saving a shortcut, leaving an empty file. Keep a
; shortcut that works, and do this last so a crash cannot leave a partial update.
!macro Shortcut LINK
  StrCpy $1 0
  FileOpen $0 "${LINK}" r
  FileSeek $0 0 END $1
  FileClose $0
  ${If} $1 = 0
    CreateShortcut "${LINK}" "$INSTDIR\Koma.exe"
  ${EndIf}
!macroend

Function .onInit
  SectionGetSize 0 $2
  IntOp $2 $2 / 512
  !insertmacro NeedSpace "$INSTDIR"
  !insertmacro NeedSpace "$TEMP"
  ; Let Koma close the player and stop its bundled servers before overwriting files.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/WAITPID=" $1
  ${IfNot} ${Errors}
    System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r1) p.r2'
    ${If} $2 != 0
      System::Call 'kernel32::WaitForSingleObject(p r2, i 30000) i.r3'
      System::Call 'kernel32::CloseHandle(p r2)'
    ${EndIf}
  ${EndIf}
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Koma requires 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Section
  ReadRegStr $0 HKLM "${EDGEKEY}" "pv"
  ReadRegStr $1 HKCU "${EDGEKEY}" "pv"
  ${If} $0 == ""
  ${AndIf} $1 == ""
    InitPluginsDir
    File /oname=$PLUGINSDIR\WebView2Setup.exe "target\WebView2Setup.exe"
    ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $2
    ${If} $2 != 0
      MessageBox MB_ICONSTOP "Microsoft WebView2 could not install. Check your connection and run Setup again." /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
  !insertmacro CloseKoma
  SetOutPath "$INSTDIR"
  ; Versions through 1.11.3 used a differently named runtime folder.
  RMDir /r "$INSTDIR\runtime\Servers - DONT TOUCH"
  File /oname=Koma.exe "${APP_EXE}"
  File "..\LICENSE"
  SetOutPath "$INSTDIR\runtime"
  File /oname=node.exe "${NODE_EXE}"
  File "target\ffmpeg.exe"
  File "target\ffmpeg-LICENSE.txt"
  File "..\server.js"
  File "..\package.json"
  File "target\auth.json"
  SetOutPath "$INSTDIR\runtime\public"
  File /r "..\public\*"
  SetOutPath "$INSTDIR\runtime\server"
  File /x "*.test.js" "..\server\*.js"
  SetOutPath "$INSTDIR\runtime\server\data"
  File "..\runtime\build\app-site\server\data\audio.json"
  File "..\runtime\build\app-site\server\data\dubindex.json"
  SetOutPath "$INSTDIR\runtime\servers\anivault-scraper"
  File "..\runtime\build\anivault\package.json"
  SetOutPath "$INSTDIR\runtime\servers\anivault-scraper\dist"
  File /r /x "*.map" /x "*.d.ts" /x ".env*" "..\runtime\build\anivault\dist\*"
  SetOutPath "$INSTDIR\runtime\servers\anivault-scraper\node_modules"
  File /r /x ".env*" /x ".bin" "..\runtime\build\anivault\node_modules\*"
  SetOutPath "$INSTDIR\runtime\servers\allanime-api"
  File "..\runtime\build\allanime\main.py"
  SetOutPath "$INSTDIR\runtime\servers\allanime-api\py"
  File /r /x "__pycache__" /x "pip" /x "Scripts" /x ".env*" "..\runtime\build\allanime\py\*"
  SetOutPath "$INSTDIR"
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/EXTRACT" $1
  IfErrors +2
  Goto done
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "Koma (Rust)"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "1.16.3"
  WriteRegStr HKCU "${REGKEY}" "Publisher" "TotallyNoire"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\Koma.exe"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  !insertmacro Shortcut "$SMPROGRAMS\Koma Rust.lnk"
  !insertmacro Shortcut "$DESKTOP\Koma Rust.lnk"
  done:
SectionEnd

Section "Uninstall"
  !insertmacro CloseKoma
  Delete "$INSTDIR\Koma.exe"
  IfErrors 0 +3
  MessageBox MB_ICONSTOP "Close Koma and run the uninstaller again." /SD IDOK
  Abort
  Delete "$SMPROGRAMS\Koma Rust.lnk"
  Delete "$DESKTOP\Koma Rust.lnk"
  DeleteRegKey HKCU "${REGKEY}"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\Uninstall.exe"
  IfFileExists "$INSTDIR\runtime\server.js" 0 +2
  RMDir /r "$INSTDIR\runtime"
  RMDir "$INSTDIR"
SectionEnd
