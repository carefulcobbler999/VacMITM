@echo off
rem Opens the pairing tool in the browser. Everything it needs stays in this folder and in uv's cache.
setlocal
title Add a vacuum
cd /d "%~dp0"
if not exist "start_onboarding_gui.py" (
  echo This file has to stay together with the others.
  echo Right-click the zip you downloaded, choose Extract All, and open the new folder.
  pause
  exit /b 1
)
set "UV=uv"
where uv >nul 2>nul && goto ready
set "UV=%~dp0uv\uv.exe"
if exist "%UV%" goto ready
echo Getting the pairing tool ready. This takes a minute, the first time only.
set "UV_UNMANAGED_INSTALL=%~dp0uv"
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol='Tls12'; irm https://astral.sh/uv/0.13.17/install.ps1 | iex"
if exist "%UV%" goto ready
echo.
echo That didn't work. Check that this computer is online, then open this file again.
pause
exit /b 1

:ready
rem Once everything is downloaded it also has to start while the internet is unplugged.
set "OFFLINE=--offline"
"%UV%" run --offline start_onboarding_gui.py --help >nul 2>nul || set "OFFLINE="
echo.
echo The pairing tool opens in your browser. Keep this window open until the vacuum is added.
echo.
"%UV%" run %OFFLINE% start_onboarding_gui.py
if errorlevel 1 pause
