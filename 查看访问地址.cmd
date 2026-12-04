@echo off
chcp 65001 >nul
title 粮库系统 - 访问地址
echo ============================================
echo   粮库系统 - 访问地址
echo ============================================
echo.
set "URL="
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
    for /f "tokens=* delims= " %%b in ("%%a") do (
        if not defined URL set "URL=http://%%b:3000"
    )
)
if not defined URL (
    echo   [错误] 没找到 IP 地址，请确认已连接校园网/Wi-Fi
    echo.
    pause
    exit /b
)
echo.
echo   ★ 访问地址：%URL%
echo.
echo   地址已复制到剪贴板，直接粘贴发群里给组员。
echo   正在为你打开浏览器……
echo.
echo %URL% | clip >nul 2>&1
start "" "%URL%"
echo   如果浏览器没自动打开，手动复制上面的地址粘贴到浏览器即可。
echo.
echo   —— 组员打不开怎么办 ——
echo   1. 地址会变，每次重新双击本脚本拿最新地址
echo   2. 让组员先 ping 这个 IP：ping 不通 = 校园网隔离，需换有线/内网穿透
echo   3. ping 通但网页打不开 = 双击「修复防火墙-组员访问.cmd」并在弹窗点"是"
echo   4. 后端没起 = 双击「统一部署-启动.cmd」，用「统一部署-状态.cmd」确认
echo.
pause
