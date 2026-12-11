@echo off
powershell.exe -NoProfile -File "%~dp0mcp\start-bridge.ps1" -CopyPairingKey
if errorlevel 1 pause
