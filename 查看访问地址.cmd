@echo off
chcp 65001 >nul
echo ============================================
echo   粮库系统 - 发给组员的访问地址
echo ============================================
echo.
echo   【固定地址，推荐】优先用这个，不会变：
echo.
echo        http://ZHENGLIQI:3000
echo.
echo   【备用：当前 IP 地址】如果上面打不开再用这个：
echo.
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
    for /f "tokens=* delims= " %%b in ("%%a") do (
        echo        http://%%b:3000
    )
)
echo.
echo   说明：
echo   1. 组员必须和你连同一个 Wi-Fi / 校园网
echo   2. IP 地址会变，所以优先用固定的那个地址
echo   3. 如果都打不开，先双击「统一部署-状态.cmd」看后端是否运行
echo.
pause
