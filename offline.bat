@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0offline.ps1" %*
pause
