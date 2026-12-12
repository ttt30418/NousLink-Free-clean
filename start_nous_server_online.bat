@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul

REM ============================================================
REM  Nous Bridge - ИНТЕРНЕТ-РЕЖИМ (слушает на всех интерфейсах).
REM  ВАЖНО: открывайте наружу только через HTTPS- reverse proxy
REM  (Caddy/nginx), иначе API-ключи идут открытым текстом.
REM ============================================================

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
set "BOSS_HOST=0.0.0.0"
set "BOSS_PORT=8787"

REM Не публикуем админ-панель с пустым или коротким токеном.
if not defined BOSS_ADMIN_TOKEN (
  echo [ERROR] Задайте BOSS_ADMIN_TOKEN длиной не менее 32 символов в env.local.bat.
  pause
  exit /b 1
)
powershell -NoProfile -Command "if ($env:BOSS_ADMIN_TOKEN.Length -lt 32) { exit 1 }"
if errorlevel 1 (
  echo [ERROR] BOSS_ADMIN_TOKEN должен содержать не менее 32 символов.
  pause
  exit /b 1
)

set "NODE=%BOSS_NODE%"
if not defined NODE set "NODE=node"
"%NODE%" --version >nul 2>&1
if errorlevel 1 (
  if exist "C:\Program Files\nodejs\node.exe" (
    set "NODE=C:\Program Files\nodejs\node.exe"
  ) else (
    echo [ERROR] Node.js не найден. Укажите BOSS_NODE.
    pause
    exit /b 1
  )
)

netstat -ano | findstr /c:":8787" | findstr /c:"LISTENING" >nul
if errorlevel 1 (
  echo [INFO] Запускаю Nous gateway на 0.0.0.0:8787 ...
  start "Nous Bridge ONLINE (8787)" /D "%ROOT%" "%NODE%" "%ROOT%gateway.js"
  timeout /t 4 /nobreak >nul
) else (
  echo [INFO] Порт 8787 уже занят - использую работающий шлюз.
)

for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "try { $h=Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 5; Write-Output ('status=' + $h.status + '; host=' + $h.host + '; challengeRequired=' + $h.challengeRequired) } catch { Write-Output 'status=offline; host=unknown; challengeRequired=false' }"`) do set "HEALTH=%%H"
echo [INFO] Health: !HEALTH!
echo !HEALTH! | findstr /c:"host=0.0.0.0" >nul
if errorlevel 1 (
  echo [ERROR] Порт 8787 отвечает, но не интернет-режим NousLink на 0.0.0.0. Остановите другой шлюз или освободите порт.
  pause
  exit /b 1
)

echo.
echo [INFO] Доступ: http://<IP-этого-ПК>:8787/v1  (лучше через HTTPS-прокси)
echo [INFO] Кабинет / регистрация: https://<ваш-домен>/cabinet
echo [INFO] Клиент: Authorization: Bearer ^<apiKey^>
echo [WARN] Без HTTPS ключи видны в открытом виде. Для публикации используйте Caddy/nginx.
echo [WARN] Персональных лимитов нет: только общая очередь и retry 429. Следите за логом.
echo [INFO] Локальный IP:
ipconfig | findstr /c:"IPv4"
start "" "http://127.0.0.1:8787/health"
echo.
pause

