@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "ROOT=%~dp0"
set "DATA_ROOT=%LOCALAPPDATA%\NousLink\data"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\secure_data_dir.ps1" -Path "%DATA_ROOT%"
if errorlevel 1 (
  echo [ERROR] Не удалось защитить каталог данных: %DATA_ROOT%
  pause
  exit /b 1
)
if not exist "%DATA_ROOT%\env.local.bat" if exist "%ROOT%env.local.bat" copy /Y "%ROOT%env.local.bat" "%DATA_ROOT%\env.local.bat" >nul
if exist "%DATA_ROOT%\env.local.bat" call "%DATA_ROOT%\env.local.bat"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
call "%ROOT%tools\ensure_admin_token.bat"
if errorlevel 1 (
  pause
  exit /b 1
)
REM Tunnel terminates HTTPS at Cloudflare; keep the local origin on loopback.
set "BOSS_HOST=127.0.0.1"
set "BOSS_PORT=8787"
set "BOSS_REQUIRE_ADMIN_TOKEN=1"
REM cloudflared connects from loopback and supplies the visitor IP header.
set "BOSS_TRUST_CLOUDFLARE_IP=1"
if not defined BOSS_ADMIN_TOKEN (
  echo [ERROR] Для публичного HTTPS-туннеля задайте BOSS_ADMIN_TOKEN длиной не менее 32 символов в env.local.bat.
  pause
  exit /b 1
)
powershell -NoProfile -Command "if ($env:BOSS_ADMIN_TOKEN.Length -lt 32) { exit 1 }"
if errorlevel 1 (
  echo [ERROR] BOSS_ADMIN_TOKEN должен содержать не менее 32 символов.
  pause
  exit /b 1
)

REM ============================================================
REM  Nous Bridge + Cloudflare Tunnel
REM  Starts the gateway, a public HTTPS tunnel and opens a local
REM  HTML page with the URL, API key and code examples.
REM
REM  Optional flags:
REM    -Quick            force a trycloudflare.com quick tunnel
REM    -UpdateConfig     write public URL into config.json
REM    -Name "Name"      name of the generated API key
REM    -NoBrowser        do not open the page automatically
REM
REM  Install cloudflared to C:\Tools\cloudflared\cloudflared.exe
REM  or set CLOUDFLARED_EXE to the full path.
REM ============================================================

powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\cloudflare_connect.ps1" %*
if errorlevel 1 (
  echo.
  echo [ERROR] Tunnel setup failed. See %LOCALAPPDATA%\NousLink\data\logs\cloudflared.err.log and the messages above.
  echo.
  pause
)

