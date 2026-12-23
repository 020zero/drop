@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0share.ps1" %*
if errorlevel 1 pause
