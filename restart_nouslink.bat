@echo off
setlocal EnableExtensions
chcp 65001 >nul

"%SystemRoot%\System32\net.exe" session >nul 2>&1
if errorlevel 1 (
  echo [INFO] Для остановки службы нужны права администратора. Открою запрос Windows UAC.
  set "NOUSLINK_RESTART_BAT=%~f0"
  powershell -NoProfile -Command "try { Start-Process -FilePath $env:NOUSLINK_RESTART_BAT -Verb RunAs -ErrorAction Stop } catch { exit 1 }"
  if errorlevel 1 (
    echo [ERROR] Повышение прав отменено или недоступно. Запустите файл правой кнопкой мыши от имени администратора.
    pause
    exit /b 1
  )
  exit /b 0
)

set "ROOT=%~dp0"
set "DATA_ROOT=%LOCALAPPDATA%\NousLink\data"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
if exist "%DATA_ROOT%\env.local.bat" call "%DATA_ROOT%\env.local.bat"
if not exist "%DATA_ROOT%\env.local.bat" if exist "%ROOT%env.local.bat" call "%ROOT%env.local.bat"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
if not defined DATA_ROOT set "DATA_ROOT=%ROOT%data"

echo ============================================================
echo  NousLink — полный перезапуск служб
echo ============================================================
echo Перезапускаю gateway.js и активный Cloudflare Tunnel.
echo Данные пользователей, ключи и квоты сохраняются.
echo.

set "RESTART_TUNNEL=0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\restart_services.ps1"
set "STOP_STATUS=%ERRORLEVEL%"
if "%STOP_STATUS%"=="3" goto :restore_gateway
if "%STOP_STATUS%"=="2" goto :stop_failed
if "%STOP_STATUS%"=="1" set "RESTART_TUNNEL=1"
if "%STOP_STATUS%"=="0" goto :services_stopped
if "%STOP_STATUS%"=="1" goto :services_stopped
goto :stop_failed

:services_stopped

echo [1/2] Запускаю gateway NousLink...
call "%ROOT%start_nouslink.bat" -NoPause -NoBrowser
if errorlevel 1 goto :gateway_failed

if /I "%RESTART_TUNNEL%"=="1" (
  echo [2/2] Возобновляю активный Cloudflare Tunnel...
  call "%ROOT%start_cloudflare_tunnel.bat" -NoBrowser
  if errorlevel 1 goto :tunnel_failed
) else (
  echo [2/2] Cloudflare Tunnel не был активен — оставляю только локальный gateway.
)

echo.
echo [OK] Службы NousLink перезапущены.
echo [INFO] OpenCode и другие пользовательские окна не закрывались.
echo.
pause
exit /b 0

:stop_failed
echo [ERROR] Не удалось безопасно остановить службы. Ничего не перезапускал.
echo Если сообщение указало на отказ в доступе, запустите BAT от имени администратора.
pause
exit /b 1

:restore_gateway
echo [ERROR] Перезапуск прерван после остановки gateway. Восстанавливаю его...
call "%ROOT%start_nouslink.bat" -NoPause -NoBrowser
echo Tunnel мог остаться остановленным; исправьте права доступа и запустите BAT снова.
pause
exit /b 1

:gateway_failed
echo [ERROR] Gateway не запустился. Диагностика: %DATA_ROOT%\logs\gateway-startup.stderr.log
pause
exit /b 1

:tunnel_failed
echo [ERROR] Gateway работает, но Tunnel не запустился. Проверьте настройки BOSS_ADMIN_TOKEN и cloudflared.
pause
exit /b 1
