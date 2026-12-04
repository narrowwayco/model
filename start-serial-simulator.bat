@echo off
cd /d "%~dp0"
node scripts\start-serial-simulator.cjs
if errorlevel 1 pause
