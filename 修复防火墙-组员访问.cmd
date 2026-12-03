@echo off
chcp 65001 >nul
title 修复粮库系统防火墙（允许组员访问）
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo 正在请求管理员权限，请在弹窗中点"是"...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\grain-depot-system\修复防火墙.ps1"
echo.
pause
