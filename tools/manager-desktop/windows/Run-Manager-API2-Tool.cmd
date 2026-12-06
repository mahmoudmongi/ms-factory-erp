@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Manager-API2-Tool.ps1"
if errorlevel 1 (
  echo.
  echo Manager API2 tool ended with an error.
  pause
)
endlocal
