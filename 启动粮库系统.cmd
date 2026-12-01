@echo off
chcp 65001 >nul
cd /d "%~dp0"
node backend\scripts\launch.js
if errorlevel 1 pause
