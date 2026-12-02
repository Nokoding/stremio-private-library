@echo off
rem Double click this file. It runs the read only preflight, then the installer. Output goes to text files next to this file.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "deploy\00-preflight.ps1" > "preflight-output.txt" 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "deploy\01-install.ps1" -InstallFfmpeg -EnableServe > "install-output.txt" 2>&1
type "install-output.txt"
echo.
echo Done. Send preflight-output.txt and install-output.txt back if anything failed.
pause
