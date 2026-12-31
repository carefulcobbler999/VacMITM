@echo off
rem Double-click to install, or to finish or check an install. Needs Windows 10 22H2 or Windows 11 23H2.
if exist "%~dp0installer\Setup.ps1" goto ready
echo.
echo   This can't run from inside the zip file, because it needs the files next to it.
echo   Right-click the zip and choose Extract All. Then open Install VacMITM in the new VacMITM folder.
echo.
pause
exit /b 1

:ready
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
rem Where Windows only allows programs it knows, scripts run with most of PowerShell switched off. Setup would close without a word.
"%PS%" -NoProfile -ExecutionPolicy Bypass -Command "if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { exit 5 }"
if not errorlevel 5 goto start
echo.
echo   Windows doesn't let setup run on this PC. On a PC of your own, that's usually Smart App Control.
echo   READ ME FIRST, next to the VacMITM folder, says what you can do.
echo.
pause
exit /b 1

:start
start "" "%PS%" -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0installer\Setup.ps1" %*
