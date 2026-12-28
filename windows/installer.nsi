Unicode true
RequestExecutionLevel user
ManifestDPIAware true
Name "NotePilot"
OutFile "NotePilot-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\NotePilot"
Icon "NotePilot.ico"
UninstallIcon "NotePilot.ico"
SetCompressor /SOLID lzma
VIProductVersion "2.3.0.0"
VIAddVersionKey /LANG=1033 "ProductName" "NotePilot"
VIAddVersionKey /LANG=1033 "FileDescription" "NotePilot desktop installer"
VIAddVersionKey /LANG=1033 "FileVersion" "2.3.0"
VIAddVersionKey /LANG=1033 "LegalCopyright" "NotePilot"
!define URL "https://hannsraaz.github.io/note-pilot/"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NotePilotWeb"
!include "MUI2.nsh"
!define MUI_ICON "NotePilot.ico"
!define MUI_UNICON "NotePilot.ico"
!define MUI_WELCOMEPAGE_TITLE "Install NotePilot"
!define MUI_WELCOMEPAGE_TEXT "Browse and save college notes from your desktop.$\r$\n$\r$\nSetup creates Start menu and desktop shortcuts for your account. Connect once to load the library. Opened PDFs are saved for offline reading."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "Open NotePilot from the Start menu or your desktop."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Menu
Var DesktopLink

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
  File "NotePilot.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ClearErrors
  CreateShortcut "$Menu" "$INSTDIR\NotePilot.exe" "" "$INSTDIR\NotePilot.ico" 0 SW_SHOWNORMAL "" "NotePilot PDF library"
  IfErrors failed
  CreateShortcut "$DesktopLink" "$INSTDIR\NotePilot.exe" "" "$INSTDIR\NotePilot.ico" 0 SW_SHOWNORMAL "" "NotePilot PDF library"
  !ifndef VERIFY
    WriteRegStr HKCU "${KEY}" "DisplayName" "NotePilot"
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.3.0"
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
  Delete "$INSTDIR\NotePilot.exe"
  Delete "$INSTDIR\NotePilot.ico"
  Delete "$INSTDIR\Uninstall.exe"
  !ifndef VERIFY
    DeleteRegKey HKCU "${KEY}"
  !endif
  RMDir "$INSTDIR"
SectionEnd
