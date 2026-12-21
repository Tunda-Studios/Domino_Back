@echo off
setlocal
cd /d "%~dp0"
node launch-connected.cjs --four
if errorlevel 1 pause
