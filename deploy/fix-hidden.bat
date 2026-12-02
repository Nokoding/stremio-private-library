@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp002-fix-hidden.ps1" > "%~dp0fix-hidden-output.txt" 2>&1
type "%~dp0fix-hidden-output.txt"
timeout /t 5 >nul
