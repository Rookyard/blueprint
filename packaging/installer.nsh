; What the installer and the uninstaller do beyond electron-builder's defaults.
; Words are written like the rest of the app: say what happens, plainly.

!include "${PROJECT_DIR}\out\packaging\installed.nsh"

; Always for this person only. Never asks for an administrator.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The default ends a running app on the spot, and unsaved work with it. This asks the person to close it,
; so the app can ask about their work. A program that runs can't have its file opened for writing.
!macro customCheckAppRunning
  StrCpy $R0 "open"
  StrCpy $R1 0
  ${While} $R0 == "open"
    StrCpy $R0 "closed"
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ClearErrors
      FileOpen $R2 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
      ${If} ${Errors}
        StrCpy $R0 "open"
      ${Else}
        FileClose $R2
      ${EndIf}
      ClearErrors
    ${EndIf}
    ${If} $R0 == "open"
      ${If} ${Silent}
        ; Nobody to ask. It may be on its way out, so wait ten seconds and then leave everything as it is.
        IntOp $R1 $R1 + 1
        ${If} $R1 > 20
          SetErrorLevel 2
          Quit
        ${EndIf}
        Sleep 500
      ${Else}
        MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "${PRODUCT_NAME} is open. Close it first, so it can save your work, and then choose Retry." IDRETRY +2
        Quit
      ${EndIf}
    ${EndIf}
  ${EndWhile}
!macroend

; The same names hold the words for the installer and, in a second pass, for the uninstaller.
!ifndef BUILD_UNINSTALLER
  !define MUI_DIRECTORYPAGE_TEXT_TOP "${PRODUCT_NAME} installs just for you, so it doesn't need an administrator. Pick another folder if you'd rather keep it somewhere else."
  !define MUI_FINISHPAGE_TITLE "${PRODUCT_NAME} is ready"
  !define MUI_FINISHPAGE_TEXT "You'll find it on your desktop and in the Start menu."
  !define MUI_FINISHPAGE_RUN_TEXT "Open ${PRODUCT_NAME}"
!else
  !define UNINSTALL_SECTION_NAME "${PRODUCT_NAME} itself"
  !define MUI_COMPONENTSPAGE_TEXT_TOP "Your projects stay where they are, whatever you choose here."
  !define MUI_COMPONENTSPAGE_TEXT_COMPLIST "Take away:"
  !define MUI_FINISHPAGE_TITLE "${PRODUCT_NAME} is gone"
  !define MUI_FINISHPAGE_TEXT "Your projects weren't touched."
!endif

; Takes away exactly the files the installer put there, and the folder only when nothing else is in it.
; The default would delete the whole folder, which could be one the person keeps other things in.
!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro removeInstalledFiles
  Delete "$INSTDIR\uninstallerIcon.ico"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  RMDir "$INSTDIR"
!macroend

; The installer keeps a copy of itself for smaller updates. We don't make those, so it's 100 MB for nothing.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
!macroend

; Downloaded new versions wait here until they go in. Not while one goes in: that installer runs from there.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
  ${endIf}
!macroend

; Off unless ticked. A silent uninstall keeps everything too.
!macro customUnInstallSection
  Section /o "un.My settings, timeline, notes and agent keys"
    SetShellVarContext current
    RMDir /r "$APPDATA\${PRODUCT_NAME}"
  SectionEnd
!macroend
