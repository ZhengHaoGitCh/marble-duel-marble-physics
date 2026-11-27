@echo off
chcp 65001 >nul
title 弹珠对决 · 公网联机
setlocal
set PORT=8765
cd /d "%~dp0"

if not exist "node_modules\ws" (
  echo 首次运行，正在安装依赖...
  call npm install --no-audit --no-fund || (echo 依赖安装失败 & pause & exit /b 1)
)

where cloudflared >nul 2>nul
if errorlevel 1 (
  echo [提示] 未找到 cloudflared，将只启动本地/局域网服务。
  echo        需要异地联机请先安装：winget install Cloudflare.cloudflared
  echo.
  node serve.js .. %PORT%
  pause
  exit /b 0
)

echo [1/2] 启动游戏服务 http://127.0.0.1:%PORT% ...
start "marble-duel-server" /min cmd /c "node serve.js .. %PORT%"
timeout /t 2 >nul

echo [2/2] 启动 Cloudflare 隧道（约 10-20 秒）...
del tunnel.log 2>nul
start "cloudflared" /min cmd /c "cloudflared tunnel --url http://127.0.0.1:%PORT% --no-autoupdate > tunnel.log 2>&1"

powershell -NoProfile -Command "$f='tunnel.log'; for($i=0;$i -lt 80;$i++){ Start-Sleep -Milliseconds 500; if(Test-Path $f){ $m=Select-String -Path $f -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if($m){ $u=$m.Matches[0].Value; Set-Content -Path 'tunnel-url.txt' -Value $u -NoNewline; Write-Host ''; Write-Host ('公网地址: ' + $u) -ForegroundColor Green; exit } } } Write-Host '未能获取公网地址，请查看 tunnel.log' -ForegroundColor Red"

echo.
echo 本机：http://127.0.0.1:%PORT%
echo 公网地址见上方绿色链接（会自动填入游戏的「复制公网邀请链接」按钮）
echo 关闭此窗口即断开联机服务。
echo.
pause >nul
taskkill /FI "WINDOWTITLE eq marble-duel-server*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq cloudflared*" /F >nul 2>&1
