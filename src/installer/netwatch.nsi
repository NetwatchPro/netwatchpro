; NetWatch Pro NSIS Installer
; Build with: makensis /DVERSION=1.0.0 /DDIST_DIR=... /DOUTPUT_EXE=... /DASSETS_DIR=... /DLICENSE_FILE=... netwatch.nsi

Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"

; ── Build params ──────────────────────────────────────────────────────────────
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef DIST_DIR
  !define DIST_DIR "..\dist\NetWatchPro"
!endif
!ifndef OUTPUT_EXE
  !define OUTPUT_EXE "..\dist\NetWatchPro_Setup.exe"
!endif
!ifndef ASSETS_DIR
  !define ASSETS_DIR "assets"
!endif
!ifndef LICENSE_FILE
  !define LICENSE_FILE "..\..\LICENSE.txt"
!endif

; ── Metadata ──────────────────────────────────────────────────────────────────
Name              "NetWatch Pro ${VERSION}"
OutFile           "${OUTPUT_EXE}"
InstallDir        "$PROGRAMFILES64\NetWatch Pro"
InstallDirRegKey  HKLM "Software\NetWatch Pro" "InstallDir"
RequestExecutionLevel admin
SetCompressor     /SOLID lzma
BrandingText      "NetWatch Pro v${VERSION}"

; ── MUI config ────────────────────────────────────────────────────────────────
!define MUI_ABORTWARNING
!define MUI_ICON                       "${ASSETS_DIR}\icon.ico"
!define MUI_UNICON                     "${ASSETS_DIR}\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP   "${ASSETS_DIR}\wizard_banner.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ASSETS_DIR}\wizard_banner.bmp"
!define MUI_WELCOMEPAGE_TITLE          "Welcome to NetWatch Pro ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT           "NetWatch Pro is an agentless network monitoring platform.$\r$\n$\r$\nMonitors switches via SNMP and Aruba AOS-CX REST API, receives Syslog and sFlow, backs up configs, and provides a real-time web dashboard.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_RUN             "$INSTDIR\NetWatchPro.exe"
!define MUI_FINISHPAGE_RUN_TEXT        "Launch NetWatch Pro"

; ── Pages ─────────────────────────────────────────────────────────────────────
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE    "${LICENSE_FILE}"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
Page custom ConfigPage ConfigPageLeave
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"

; ── Variables ─────────────────────────────────────────────────────────────────
Var SnmpCommunity
Var ApiPort
Var SyslogPort
Var SFlowPort
Var WmiDomain
Var WmiUser
Var WmiPass
Var Dialog

; ── Config page ───────────────────────────────────────────────────────────────
Function ConfigPage
  !insertmacro MUI_HEADER_TEXT "Initial Configuration" \
    "These settings are written to .env and can be changed anytime"

  nsDialogs::Create 1018
  Pop $Dialog
  StrCmp $Dialog "error" 0 +2
    Abort

  ${NSD_CreateLabel}    0   8u 100% 10u "SNMP Community String (read-only):"
  ${NSD_CreateText}     0  20u 180u 12u "public"
  Pop $SnmpCommunity

  ${NSD_CreateLabel}    0  38u 100% 10u "Web Dashboard Port:"
  ${NSD_CreateText}     0  50u  60u 12u "8000"
  Pop $ApiPort

  ${NSD_CreateLabel}    0  68u 100% 10u "Syslog UDP Port (514 requires admin):"
  ${NSD_CreateText}     0  80u  60u 12u "514"
  Pop $SyslogPort

  ${NSD_CreateLabel}    0  98u 100% 10u "sFlow UDP Port:"
  ${NSD_CreateText}     0 110u  60u 12u "6343"
  Pop $SFlowPort

  ${NSD_CreateLabel}    0 128u 100% 10u "WMI Domain (leave blank if not using WMI):"
  ${NSD_CreateText}     0 140u 180u 12u ""
  Pop $WmiDomain

  ${NSD_CreateLabel}    0 158u 100% 10u "WMI Service Account Username:"
  ${NSD_CreateText}     0 170u 180u 12u ""
  Pop $WmiUser

  ${NSD_CreateLabel}    0 188u 100% 10u "WMI Service Account Password:"
  ${NSD_CreatePassword} 0 200u 180u 12u ""
  Pop $WmiPass

  nsDialogs::Show
FunctionEnd

Function ConfigPageLeave
  ${NSD_GetText} $SnmpCommunity $SnmpCommunity
  ${NSD_GetText} $ApiPort       $ApiPort
  ${NSD_GetText} $SyslogPort    $SyslogPort
  ${NSD_GetText} $SFlowPort     $SFlowPort
  ${NSD_GetText} $WmiDomain     $WmiDomain
  ${NSD_GetText} $WmiUser       $WmiUser
  ${NSD_GetText} $WmiPass       $WmiPass
FunctionEnd

; ── Components ────────────────────────────────────────────────────────────────
SectionGroup /e "NetWatch Pro" SEC_GRP

  Section "Core Application (required)" SEC_CORE
    SectionIn RO

    SetOutPath "$INSTDIR"
    File /r "${DIST_DIR}\*.*"

    CreateDirectory "$INSTDIR\data"

    ; Write .env
    FileOpen  $0 "$INSTDIR\.env" w
    FileWrite $0 "# NetWatch Pro Configuration$\r$\n"
    FileWrite $0 "DATABASE_URL=sqlite+aiosqlite:///./data/netwatch.db$\r$\n"
    FileWrite $0 "API_HOST=0.0.0.0$\r$\n"
    FileWrite $0 "API_PORT=$ApiPort$\r$\n"
    FileWrite $0 "LOG_LEVEL=INFO$\r$\n$\r$\n"
    FileWrite $0 "SNMP_COMMUNITY=$SnmpCommunity$\r$\n"
    FileWrite $0 "SNMP_POLL_INTERVAL=60$\r$\n"
    FileWrite $0 "SNMP_INTERFACE_POLL_INTERVAL=30$\r$\n$\r$\n"
    FileWrite $0 "SYSLOG_HOST=0.0.0.0$\r$\n"
    FileWrite $0 "SYSLOG_PORT=$SyslogPort$\r$\n"
    FileWrite $0 "SYSLOG_RETENTION_DAYS=30$\r$\n$\r$\n"
    FileWrite $0 "SFLOW_HOST=0.0.0.0$\r$\n"
    FileWrite $0 "SFLOW_PORT=$SFlowPort$\r$\n"
    FileWrite $0 "SFLOW_RETENTION_HOURS=24$\r$\n$\r$\n"
    FileWrite $0 "WMI_DOMAIN=$WmiDomain$\r$\n"
    FileWrite $0 "WMI_USERNAME=$WmiUser$\r$\n"
    FileWrite $0 "WMI_PASSWORD=$WmiPass$\r$\n"
    FileWrite $0 "WMI_POLL_INTERVAL=60$\r$\n$\r$\n"
    FileWrite $0 "LLDP_POLL_INTERVAL=300$\r$\n$\r$\n"
    FileWrite $0 "SMTP_HOST=$\r$\n"
    FileWrite $0 "SMTP_PORT=587$\r$\n"
    FileWrite $0 "SMTP_USE_TLS=true$\r$\n"
    FileWrite $0 "ALERT_TO_EMAILS=[]$\r$\n"
    FileWrite $0 "TEAMS_WEBHOOK_URL=$\r$\n"
    FileWrite $0 "SLACK_WEBHOOK_URL=$\r$\n"
    FileWrite $0 "PAGERDUTY_ROUTING_KEY=$\r$\n$\r$\n"
    FileWrite $0 "ALERT_CPU_WARN=70$\r$\n"
    FileWrite $0 "ALERT_CPU_CRIT=90$\r$\n"
    FileWrite $0 "ALERT_MEM_WARN=80$\r$\n"
    FileWrite $0 "ALERT_MEM_CRIT=95$\r$\n"
    FileWrite $0 "ALERT_DISK_WARN=80$\r$\n"
    FileWrite $0 "ALERT_DISK_CRIT=90$\r$\n"
    FileWrite $0 "ALERT_SUPPRESS_MINUTES=15$\r$\n"
    FileClose $0

    ; Registry
    WriteRegStr   HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "DisplayName"     "NetWatch Pro ${VERSION}"
    WriteRegStr   HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "UninstallString" "$INSTDIR\Uninstall.exe"
    WriteRegStr   HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "InstallLocation" "$INSTDIR"
    WriteRegStr   HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "Publisher"       "NetWatch Pro"
    WriteRegStr   HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "DisplayVersion"  "${VERSION}"
    WriteRegStr   HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "DisplayIcon"     "$INSTDIR\icon.ico"
    WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "NoModify" 1
    WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro" "NoRepair" 1
    WriteRegStr   HKLM "Software\NetWatch Pro" "InstallDir" "$INSTDIR"
    WriteRegStr   HKLM "Software\NetWatch Pro" "Version"    "${VERSION}"
    WriteUninstaller "$INSTDIR\Uninstall.exe"

    ; Firewall rules
    nsExec::ExecToLog 'netsh advfirewall firewall add rule name="NetWatch Pro Dashboard" protocol=TCP localport=$ApiPort dir=in action=allow enable=yes profile=any'
    nsExec::ExecToLog 'netsh advfirewall firewall add rule name="NetWatch Pro Syslog" protocol=UDP localport=$SyslogPort dir=in action=allow enable=yes profile=any'
    nsExec::ExecToLog 'netsh advfirewall firewall add rule name="NetWatch Pro sFlow" protocol=UDP localport=$SFlowPort dir=in action=allow enable=yes profile=any'

  SectionEnd

  Section "Start Menu Shortcuts" SEC_MENU
    CreateDirectory "$SMPROGRAMS\NetWatch Pro"
    CreateShortCut  "$SMPROGRAMS\NetWatch Pro\NetWatch Pro.lnk"       "$INSTDIR\NetWatchPro.exe" "" "$INSTDIR\icon.ico"
    CreateShortCut  "$SMPROGRAMS\NetWatch Pro\Edit Configuration.lnk" "notepad.exe" '$INSTDIR\.env'
    CreateShortCut  "$SMPROGRAMS\NetWatch Pro\Open Dashboard.lnk"     "http://localhost:$ApiPort"
    CreateShortCut  "$SMPROGRAMS\NetWatch Pro\Uninstall.lnk"          "$INSTDIR\Uninstall.exe"
  SectionEnd

  Section "Desktop Shortcut" SEC_DESKTOP
    CreateShortCut "$DESKTOP\NetWatch Pro.lnk" "$INSTDIR\NetWatchPro.exe" "" "$INSTDIR\icon.ico"
  SectionEnd

  Section /o "Install as Windows Service" SEC_SERVICE
    DetailPrint "Registering Windows service..."
    nsExec::ExecToLog 'sc create "NetWatchPro" binPath= "\"$INSTDIR\NetWatchPro.exe\"" start= auto DisplayName= "NetWatch Pro Monitoring"'
    nsExec::ExecToLog 'sc description NetWatchPro "NetWatch Pro agentless network and systems monitor"'
    nsExec::ExecToLog 'sc start NetWatchPro'
    DetailPrint "Service registered."
  SectionEnd

SectionGroupEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_CORE}    "Core application files (required)."
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_MENU}    "Start Menu shortcuts."
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_DESKTOP} "Desktop shortcut."
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_SERVICE} "Run as a Windows Service (auto-starts on boot)."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  ReadRegStr $0 HKLM "Software\NetWatch Pro" "InstallDir"
  StrCmp $0 "" init_done
    MessageBox MB_YESNO|MB_ICONQUESTION \
      "NetWatch Pro is already installed.$\r$\nReinstall / upgrade?" \
      IDYES init_done
    Abort
  init_done:
  StrCpy $SnmpCommunity "public"
  StrCpy $ApiPort       "8000"
  StrCpy $SyslogPort    "514"
  StrCpy $SFlowPort     "6343"
  StrCpy $WmiDomain     ""
  StrCpy $WmiUser       ""
  StrCpy $WmiPass       ""
FunctionEnd

Section "Uninstall"
  nsExec::ExecToLog 'sc stop NetWatchPro'
  nsExec::ExecToLog 'sc delete NetWatchPro'
  Sleep 1000
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="NetWatch Pro Dashboard"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="NetWatch Pro Syslog"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="NetWatch Pro sFlow"'

  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Keep monitoring database and logs?" \
    IDYES keep_data
  RMDir /r "$INSTDIR\data"
  keep_data:

  RMDir /r "$INSTDIR\_internal"
  Delete   "$INSTDIR\NetWatchPro.exe"
  Delete   "$INSTDIR\.env"
  Delete   "$INSTDIR\.env.example"
  Delete   "$INSTDIR\README.md"
  Delete   "$INSTDIR\LICENSE.txt"
  Delete   "$INSTDIR\icon.ico"
  Delete   "$INSTDIR\Uninstall.exe"
  RMDir    "$INSTDIR"

  RMDir /r "$SMPROGRAMS\NetWatch Pro"
  Delete   "$DESKTOP\NetWatch Pro.lnk"

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NetWatchPro"
  DeleteRegKey HKLM "Software\NetWatch Pro"

  MessageBox MB_ICONINFORMATION "NetWatch Pro has been uninstalled."
SectionEnd
