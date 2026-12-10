; Bellwether's steps in Tauri's NSIS installer (scripts/build-windows.mjs, through
; tauri.windows.dist.conf.json). Tauri inserts these macros into its own installer.nsi.
; The install is per user (no administrator), in %LOCALAPPDATA%\Bellwether:
;   Bellwether.exe                the strip, the tray and the setup window
;   bin\bellwether.exe            the console CLI (the setup window can put bin\ on PATH)
;   bin\bellwether-brain.exe      the brain, with no window ("Bellwether brain")
;   pets\<name>\animations.xml    the bundled pets
; The user's files (%APPDATA%\Bellwether: token, config, state) are never touched here.

!macro NSIS_HOOK_PREINSTALL
  ; The installer closes Bellwether.exe itself. A running brain (bin\bellwether-brain.exe)
  ; or a `bellwether status --watch` in a terminal (bin\bellwether.exe) would keep its
  ; file from being replaced. Windows lets a running exe be renamed, so each is moved
  ; aside and the new one goes in beside it. The strip, started after the install, stops
  ; an old brain of this install and starts the new one (its version check). The
  ; renamed files are deleted at the next install, or by the uninstaller.
  Delete "$INSTDIR\bin\bellwether.exe.old"
  Delete "$INSTDIR\bin\bellwether-brain.exe.old"
  ${If} ${FileExists} "$INSTDIR\bin\bellwether.exe"
    Rename "$INSTDIR\bin\bellwether.exe" "$INSTDIR\bin\bellwether.exe.old"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\bin\bellwether-brain.exe"
    Rename "$INSTDIR\bin\bellwether-brain.exe" "$INSTDIR\bin\bellwether-brain.exe.old"
  ${EndIf}
!macroend

; Tauri checks for a running Bellwether.exe only after the step above. If the install stops
; there (Cancel on "Bellwether is running", or the app can't be closed), or anywhere later,
; the old exes are put back, so the install that was there still works: its CLI, its brain's
; start-at-login entry and its uninstaller all need bin\bellwether*.exe.
Function .onInstFailed
  ${IfNot} ${FileExists} "$INSTDIR\bin\bellwether.exe"
    Rename "$INSTDIR\bin\bellwether.exe.old" "$INSTDIR\bin\bellwether.exe"
  ${EndIf}
  ${IfNot} ${FileExists} "$INSTDIR\bin\bellwether-brain.exe"
    Rename "$INSTDIR\bin\bellwether-brain.exe.old" "$INSTDIR\bin\bellwether-brain.exe"
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_PREUNINSTALL
  ; Only when Bellwether is being removed, not when an update replaces it ($UpdateMode).
  ${If} $UpdateMode <> 1
    ; First a note of what is set up, in the app's data folder (reinstall.json). An upgrade
    ; run by hand uninstalls this way too (Tauri's "Uninstall before installing", which is
    ; the default), and so can an uninstall that stops halfway: the install that follows,
    ; or .onUninstFailed below, puts back what the note lists (within 15 minutes).
    nsExec::ExecToLog '"$INSTDIR\bin\bellwether.exe" reinstall save'
    Pop $0
    ; The hooks first: left in Claude Code's settings with no brain to answer, every tool
    ; call would wait for one. A backup of the settings file is kept beside it.
    DetailPrint "Removing Bellwether's hooks from Claude Code's settings"
    nsExec::ExecToLog '"$INSTDIR\bin\bellwether.exe" hooks uninstall --write'
    Pop $0
    ; Both start-at-login entries, and the running strip and brain with them.
    DetailPrint "Removing Bellwether's start-at-login entries"
    nsExec::ExecToLog '"$INSTDIR\bin\bellwether.exe" autostart uninstall --write'
    Pop $0
    ; bin\ off the user's PATH, if the setup window put it there.
    DetailPrint "Removing Bellwether from your PATH"
    nsExec::ExecToLog '"$INSTDIR\bin\bellwether.exe" path uninstall --write'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; After an upgrade that uninstalled first: the hooks, start at login and PATH it took
  ; away, from its note. Nothing without a recent note. An update through the app
  ; (/UPDATE) took nothing away.
  ${If} $UpdateMode <> 1
    nsExec::ExecToLog '"$INSTDIR\bin\bellwether.exe" reinstall restore'
    Pop $0
  ${EndIf}
!macroend

; The uninstall stopped after the steps above (Cancel on "Bellwether is running", or the app
; couldn't be closed): Bellwether is still installed, so what they took away goes back.
Function un.onUninstFailed
  nsExec::ExecToLog '"$INSTDIR\bin\bellwether.exe" reinstall restore'
  Pop $0
FunctionEnd

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$INSTDIR\bin\bellwether.exe.old"
    Delete "$INSTDIR\bin\bellwether-brain.exe.old"
    RMDir "$INSTDIR\bin"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
