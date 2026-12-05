@echo off
chcp 65001 >nul
cd /d "%~dp0"
node deploy\unified.mjs start
if errorlevel 1 (
  pause
  exit /b 1
)
echo.
echo 本机访问：http://127.0.0.1:3000
echo 组员访问：http://%COMPUTERNAME%:3000 （需网络互通）
echo 后端已在后台运行，可以关闭此窗口；请保持电脑开机且不休眠。
pause
