@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "ROOT=%~dp0"
set "DATA_ROOT=%LOCALAPPDATA%\NousLink\data"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
if exist "%DATA_ROOT%\env.local.bat" call "%DATA_ROOT%\env.local.bat"
if not defined NOUSBRIDGE_DATA_DIR if not exist "%DATA_ROOT%\env.local.bat" if exist "%ROOT%env.local.bat" call "%ROOT%env.local.bat"
if defined NOUSBRIDGE_DATA_DIR (
  set "PIDFILE=%NOUSBRIDGE_DATA_DIR%\logs\cloudflared.pid"
) else (
  set "PIDFILE=%LOCALAPPDATA%\NousLink\data\logs\cloudflared.pid"
)

if not exist "%PIDFILE%" (
  echo [INFO] No tunnel PID file found. Nothing to stop.
  exit /b 0
)

set /p PID=<"%PIDFILE%"
if not defined PID (
  echo [INFO] Empty PID file. Nothing to stop.
  exit /b 0
)

taskkill /PID %PID% /F >nul 2>&1
if errorlevel 1 (
  echo [INFO] Process %PID% is already gone.
) else (
  echo [OK] Tunnel stopped (PID %PID%).
)
del "%PIDFILE%" >nul 2>&1
exit /b 0

