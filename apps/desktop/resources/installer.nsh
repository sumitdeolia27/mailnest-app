; Added to the MailNest installer by electron-builder (nsis.include).
; MailNest registers mailnest:// links for its Open MailNest button. Uninstalling removes them,
; but not during an update, when the new version registers them again.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\mailnest"
  ${endIf}
!macroend
