; The installer of Quarc Rover, for this user only: no administrator is needed.
; Maps, settings and the login are in %LOCALAPPDATA%\QuarcHome: neither installing
; nor removing touches them. Built by build.ps1, which gives VERSION, FILES, OUT.
Unicode true
ManifestDPIAware true
!include MUI2.nsh
Name "Quarc Rover"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Quarc Rover"
SetCompressor /SOLID lzma
BrandingText "Quarc Rover ${VERSION}"
VIProductVersion "${VERSION}.0"
!define ABOUT "Software\Microsoft\Windows\CurrentVersion\Uninstall\Quarc Rover"

!define MUI_ICON "${FILES}\app\game\web\icon.ico"
!define MUI_UNICON "${FILES}\app\game\web\icon.ico"
!define MUI_BGCOLOR FFD21F
!define MUI_TEXTCOLOR 1C1F1E
!define MUI_WELCOMEFINISHPAGE_BITMAP "${FILES}\side.bmp"
!define MUI_WELCOMEPAGE_TITLE "Quarc Rover ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "$(WELCOME)"
!define MUI_FINISHPAGE_TITLE "$(READY)"
!define MUI_FINISHPAGE_TEXT "$(NEXT)"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Quarc Rover.exe"
!define MUI_FINISHPAGE_RUN_TEXT "$(RUN)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Turkish"
!insertmacro MUI_LANGUAGE "English"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "Quarc Rover"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "Quarc Rover setup"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "QuarcNet"

LangString WELCOME ${LANG_TURKISH} "Robot süpürgeniz için ev içi uygulama.$\r$\n$\r$\nBilgisayar, robotla aynı ev ağında olmalı. Telefondan da kullanmak için Windows güvenlik duvarı sorduğunda özel ağlara izin verin."
LangString WELCOME ${LANG_ENGLISH} "The app at home for your robot vacuum.$\r$\n$\r$\nThe computer has to be on the same home network as the robot. To use it from a phone too, allow private networks when the Windows firewall asks."
LangString READY ${LANG_TURKISH} "Quarc Rover kuruldu"
LangString READY ${LANG_ENGLISH} "Quarc Rover is installed"
LangString NEXT ${LANG_TURKISH} "İlk açılışta Xiaomi Home uygulamasıyla okutacağınız bir kod gösterir.$\r$\n$\r$\nÇalıştığı sürece simgesi saatin yanında durur: oradan açılır ve kapatılır."
LangString NEXT ${LANG_ENGLISH} "The first time, it shows a code to scan with the Xiaomi Home app.$\r$\n$\r$\nWhile it runs, its icon is beside the clock: open and close it there."
LangString RUN ${LANG_TURKISH} "Şimdi aç"
LangString RUN ${LANG_ENGLISH} "Open it now"
LangString BUSY ${LANG_TURKISH} "Quarc Rover açık. Önce onu kapatın: Diğer, Uygulamayı kapat."
LangString BUSY ${LANG_ENGLISH} "Quarc Rover is open. Close it first: More, Close the app."
LangString KEPT ${LANG_TURKISH} "Haritalarınız, ayarlarınız ve Xiaomi girişiniz silinmedi. Yerleri:"
LangString KEPT ${LANG_ENGLISH} "Your maps, settings and Xiaomi login were not deleted. They are in:"

; Not while it runs: the robot may be out with it.
!macro NOT_RUNNING
  again:
  System::Call 'kernel32::OpenMutex(i 0x100000, i 0, t "QuarcRover") p .r0'
  StrCmp $0 0 free
  System::Call 'kernel32::CloseHandle(p r0)'
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(BUSY)" /SD IDCANCEL IDRETRY again
  SetErrorLevel 2
  Quit
  free:
!macroend

Function .onInit
  StrCpy $LANGUAGE ${LANG_TURKISH}
  !define MUI_LANGDLL_ALWAYSSHOW
  !define MUI_LANGDLL_WINDOWTITLE "Quarc Rover"
  !define MUI_LANGDLL_INFO "Dil seçin / Choose a language"
  !insertmacro MUI_LANGDLL_DISPLAY
  !insertmacro NOT_RUNNING
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  ; What an earlier version left: only its own folders.
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\node"
  File "${FILES}\Quarc Rover.exe"
  File /r "${FILES}\app"
  File /r "${FILES}\node"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Quarc Rover.lnk" "$INSTDIR\Quarc Rover.exe"
  CreateShortcut "$DESKTOP\Quarc Rover.lnk" "$INSTDIR\Quarc Rover.exe"
  WriteRegStr HKCU "${ABOUT}" "DisplayName" "Quarc Rover"
  WriteRegStr HKCU "${ABOUT}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ABOUT}" "Publisher" "QuarcNet"
  WriteRegStr HKCU "${ABOUT}" "DisplayIcon" "$INSTDIR\Quarc Rover.exe"
  WriteRegStr HKCU "${ABOUT}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ABOUT}" "Language" "$LANGUAGE"
  WriteRegStr HKCU "${ABOUT}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${ABOUT}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${ABOUT}" "NoModify" 1
  WriteRegDWORD HKCU "${ABOUT}" "NoRepair" 1
SectionEnd

Function un.onInit
  ReadRegStr $0 HKCU "${ABOUT}" "Language"
  StrCmp $0 "" +2
  StrCpy $LANGUAGE $0
  !insertmacro NOT_RUNNING
FunctionEnd

Section Uninstall
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\node"
  Delete "$INSTDIR\Quarc Rover.exe"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Quarc Rover.lnk"
  Delete "$DESKTOP\Quarc Rover.lnk"
  DeleteRegKey HKCU "${ABOUT}"
  MessageBox MB_OK "$(KEPT)$\r$\n$LOCALAPPDATA\QuarcHome" /SD IDOK
SectionEnd
