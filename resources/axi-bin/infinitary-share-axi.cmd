@echo off
setlocal DisableDelayedExpansion
if not defined INFINITARY_AXI_BASH (
  echo error: this shell has no Git Bash configured, so %~n0 cannot run
  echo code: NO_CHANNEL
  exit /b 1
)
set "INFINITARY_WIN_TOOL=%~n0"
set "INFINITARY_WIN_DIR=%~dp0"
set "INFINITARY_WIN_SELF=%~f0"
setlocal EnableDelayedExpansion
set "INFINITARY_WIN_CMDLINE=!cmdcmdline!"
if /i not "!INFINITARY_WIN_CMDLINE!"=="!INFINITARY_WIN_CMDLINE: /c=!" goto :from_cmdline
endlocal
"%INFINITARY_AXI_BASH%" "%~dp0infinitary-crew-shell" --exec "%~dp0infinitary-win-launch" --argv %*
exit /b %ERRORLEVEL%
:from_cmdline
"!INFINITARY_AXI_BASH!" "!INFINITARY_WIN_DIR!infinitary-crew-shell" --exec "!INFINITARY_WIN_DIR!infinitary-win-launch"
exit %ERRORLEVEL%
