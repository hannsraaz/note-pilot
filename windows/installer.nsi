Unicode true
RequestExecutionLevel user
ManifestDPIAware true
Name "Syllo"
OutFile "NotePilot-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\NotePilot"
Icon "NotePilot.ico"
UninstallIcon "NotePilot.ico"
SetCompressor /SOLID lzma
VIProductVersion "2.9.0.0"
VIAddVersionKey /LANG=1033 "ProductVersion" "2.9.0.0"
VIAddVersionKey /LANG=1033 "ProductName" "Syllo"
VIAddVersionKey /LANG=1033 "FileDescription" "Syllo desktop installer"
VIAddVersionKey /LANG=1033 "FileVersion" "2.9.0"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Syllo"
!define URL "https://hannsraaz.github.io/note-pilot/"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NotePilotWeb"
!include "MUI2.nsh"
!include "nsDialogs.nsh"
Var StartupRefresh
Var RefreshControl
!define MUI_ICON "NotePilot.ico"
!define MUI_UNICON "NotePilot.ico"
!define MUI_WELCOMEPAGE_TITLE "Install Syllo"
!define MUI_WELCOMEPAGE_TEXT "Browse and save college notes from your desktop.$\r$\n$\r$\nSetup creates Start menu and desktop shortcuts for your account. Connect once to load the library. Opened PDFs are saved for offline reading."
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_HEADER_TEXT "Windows privacy policy"
!define MUI_PAGE_HEADER_SUBTEXT "Review what Syllo stores and sends before installing."
!define MUI_LICENSEPAGE_TEXT_TOP "Scroll to read the policy. Use Next to choose startup behavior."
!define MUI_LICENSEPAGE_TEXT_BOTTOM "A copy will be installed with Syllo."
!define MUI_LICENSEPAGE_BUTTON "Next >"
!insertmacro MUI_PAGE_LICENSE "windows-privacy.txt"
Page custom StartupPage SaveStartup
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "Open Syllo from the Start menu or your desktop."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ; Silent installations default to manual requests.
  StrCpy $StartupRefresh 0
  IfSilent done
  IfFileExists "$INSTDIR\manual-refresh" done
  StrCpy $StartupRefresh 1
  done:
FunctionEnd

Function StartupPage
  !insertmacro MUI_HEADER_TEXT "Online library" "Choose when Syllo connects."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateCheckbox} 0 10u 100% 24u "Refresh the catalog and sync signed-in bookmarks on startup"
  Pop $RefreshControl
  ${NSD_SetState} $RefreshControl $StartupRefresh
  ${NSD_CreateLabel} 0 40u 100% 60u "Leave this off to start with your local library. Select Refresh inside the app to connect to Syllo. Signing in, viewing online PDFs and sharing notes also use the network when requested."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function SaveStartup
  ${NSD_GetState} $RefreshControl $StartupRefresh
FunctionEnd

Var Menu
Var DesktopLink

!macro LinkPaths
  SetShellVarContext current
  !ifdef VERIFY
    StrCpy $Menu "$INSTDIR\Menu.lnk"
    StrCpy $DesktopLink "$INSTDIR\Desktop.lnk"
  !else
    StrCpy $Menu "$SMPROGRAMS\Syllo.lnk"
    StrCpy $DesktopLink "$DESKTOP\Syllo.lnk"
  !endif
!macroend

Section "Syllo"
  !ifdef VERIFY
    StrCpy $INSTDIR "$EXEDIR\test-app"
  !endif
  !insertmacro LinkPaths
  SetOutPath "$INSTDIR"
  File "NotePilot.ico"
  File "NotePilot.exe"
  File "windows-privacy.txt"
  ${If} $StartupRefresh == 0
    ClearErrors
    FileOpen $0 "$INSTDIR\manual-refresh" w
    IfErrors failed
    FileClose $0
  ${Else}
    Delete "$INSTDIR\manual-refresh"
    IfFileExists "$INSTDIR\manual-refresh" failed
  ${EndIf}
  SetOutPath "$INSTDIR\fonts"
  File "fonts\Poppins-Regular.ttf"
  File "fonts\Poppins-SemiBold.ttf"
  File "fonts\Poppins-Bold.ttf"
  File "fonts\OFL.txt"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ClearErrors
  !ifndef VERIFY
    IfFileExists "$Menu" +2
    Rename "$SMPROGRAMS\NotePilot.lnk" "$Menu"
    IfFileExists "$DesktopLink" +2
    Rename "$DESKTOP\NotePilot.lnk" "$DesktopLink"
    ClearErrors
  !endif
  CreateShortcut "$Menu" "$INSTDIR\NotePilot.exe" "" "$INSTDIR\NotePilot.ico" 0 SW_SHOWNORMAL "" "Syllo PDF library"
  IfErrors failed
  CreateShortcut "$DesktopLink" "$INSTDIR\NotePilot.exe" "" "$INSTDIR\NotePilot.ico" 0 SW_SHOWNORMAL "" "Syllo PDF library"
  !ifndef VERIFY
    WriteRegStr HKCU "${KEY}" "DisplayName" "Syllo"
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.9.0"
    WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\NotePilot.ico"
    WriteRegStr HKCU "${KEY}" "URLInfoAbout" "${URL}"
    WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  !endif
  Goto done
  failed:
    Abort "Could not create the Syllo shortcut."
  done:
SectionEnd

Section "Uninstall"
  !insertmacro LinkPaths
  Delete "$Menu"
  Delete "$DesktopLink"
  Delete "$INSTDIR\fonts\Poppins-Regular.ttf"
  Delete "$INSTDIR\fonts\Poppins-SemiBold.ttf"
  Delete "$INSTDIR\fonts\Poppins-Bold.ttf"
  Delete "$INSTDIR\fonts\OFL.txt"
  RMDir "$INSTDIR\fonts"
  Delete "$INSTDIR\windows-privacy.txt"
  Delete "$INSTDIR\manual-refresh"
  Delete "$INSTDIR\NotePilot.exe"
  Delete "$INSTDIR\NotePilot.ico"
  Delete "$INSTDIR\Uninstall.exe"
  !ifndef VERIFY
    DeleteRegKey HKCU "${KEY}"
  !endif
  RMDir "$INSTDIR"
SectionEnd
