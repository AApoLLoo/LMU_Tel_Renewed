; The app was called FBT Bridge: that one is removed, with its shortcuts and its web cache. Its data
; stays where it is: NMFS takes it over when it first starts (src/old_name.rs).
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FBT Bridge" "InstallLocation"
  ${If} $R0 != ""
    ; Written between quotes.
    StrCpy $R0 $R0 -1 1
    ; "_?=": it runs from there, and is waited for.
    ExecWait '"$R0\uninstall.exe" /S /DELETEAPPDATA _?=$R0'
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  ${EndIf}
!macroend
