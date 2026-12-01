@echo off
chcp 65001 >nul
cd /d "%~dp0.."
node deploy\unified.mjs stop
if errorlevel 1 pause
