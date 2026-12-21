@echo off
setlocal
cd /d "%~dp0"
node launch-connected.cjs
if errorlevel 1 pause
