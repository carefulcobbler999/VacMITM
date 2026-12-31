@echo off
rem Double-click to open the router part again and check it. Changes nothing.
if exist "%~dp0installer\Setup.ps1" goto ready
echo.
echo   This can't run from inside the zip file, because it needs the files next to it.
echo   Right-click the zip and choose Extract All. Then open Install VacMITM in the new VacMITM folder.
echo.
pause
exit /b 1

:ready
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
start "" "%PS%" -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0installer\Setup.ps1" -Router
