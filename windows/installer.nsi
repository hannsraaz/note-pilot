Unicode true
RequestExecutionLevel user
ManifestDPIAware true
Name "NotePilot"
OutFile "NotePilot-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\NotePilot"
Icon "NotePilot.ico"
UninstallIcon "NotePilot.ico"
SetCompressor /SOLID lzma
VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1033 "ProductName" "NotePilot"
VIAddVersionKey /LANG=1033 "FileDescription" "NotePilot web app installer"
VIAddVersionKey /LANG=1033 "FileVersion" "1.0.0"
VIAddVersionKey /LANG=1033 "LegalCopyright" "NotePilot"
!define URL "https://hannsraaz.github.io/note-pilot/"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NotePilotWeb"
!include "MUI2.nsh"
!define MUI_ICON "NotePilot.ico"
!define MUI_UNICON "NotePilot.ico"
!define MUI_WELCOMEPAGE_TITLE "Install NotePilot"
!define MUI_WELCOMEPAGE_TEXT "Browse and share college notes from your desktop.$\r$\n$\r$\nSetup creates Start menu and desktop shortcuts for your account. NotePilot runs in a dedicated Microsoft Edge or Google Chrome window and needs an internet connection."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "Open NotePilot from the Start menu or your desktop."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Browser
Var Menu
Var DesktopLink
Function .onInit
  StrCpy $Browser "$PROGRAMFILES32\Microsoft\Edge\Application\msedge.exe"
  IfFileExists "$Browser" ready
  StrCpy $Browser "$PROGRAMFILES64\Microsoft\Edge\Application\msedge.exe"
  IfFileExists "$Browser" ready
  StrCpy $Browser "$PROGRAMFILES64\Google\Chrome\Application\chrome.exe"
  IfFileExists "$Browser" ready
  StrCpy $Browser "$PROGRAMFILES32\Google\Chrome\Application\chrome.exe"
  IfFileExists "$Browser" ready
  StrCpy $Browser "$LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  IfFileExists "$Browser" ready
  MessageBox MB_ICONSTOP "Install Microsoft Edge or Google Chrome, then run setup again." /SD IDOK
  Abort
  ready:
FunctionEnd

!macro LinkPaths
  SetShellVarContext current
  !ifdef VERIFY
    StrCpy $Menu "$INSTDIR\Menu.lnk"
    StrCpy $DesktopLink "$INSTDIR\Desktop.lnk"
  !else
    StrCpy $Menu "$SMPROGRAMS\NotePilot.lnk"
    StrCpy $DesktopLink "$DESKTOP\NotePilot.lnk"
  !endif
!macroend

Section "NotePilot"
  !ifdef VERIFY
    StrCpy $INSTDIR "$EXEDIR\test-app"
  !endif
  !insertmacro LinkPaths
  SetOutPath "$INSTDIR"
  File "NotePilot.ico"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ClearErrors
  CreateShortcut "$Menu" "$Browser" "--app=${URL}" "$INSTDIR\NotePilot.ico" 0 SW_SHOWNORMAL "" "NotePilot PDF library"
  IfErrors failed
  CreateShortcut "$DesktopLink" "$Browser" "--app=${URL}" "$INSTDIR\NotePilot.ico" 0 SW_SHOWNORMAL "" "NotePilot PDF library"
  !ifndef VERIFY
    WriteRegStr HKCU "${KEY}" "DisplayName" "NotePilot"
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "1.0.0"
    WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\NotePilot.ico"
    WriteRegStr HKCU "${KEY}" "URLInfoAbout" "${URL}"
    WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  !endif
  Goto done
  failed:
    Abort "Could not create the NotePilot shortcut."
  done:
SectionEnd

Section "Uninstall"
  !insertmacro LinkPaths
  Delete "$Menu"
  Delete "$DesktopLink"
  Delete "$INSTDIR\NotePilot.ico"
  Delete "$INSTDIR\Uninstall.exe"
  !ifndef VERIFY
    DeleteRegKey HKCU "${KEY}"
  !endif
  RMDir "$INSTDIR"
SectionEnd
