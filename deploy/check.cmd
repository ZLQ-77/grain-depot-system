@echo off
chcp 65001 >nul
cd /d "%~dp0.."
node deploy\unified.mjs check
if errorlevel 1 pause
