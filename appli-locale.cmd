@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0appli-locale.ps1" %*
if errorlevel 1 pause
