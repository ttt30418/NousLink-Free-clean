@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
set "NO_PAUSE=0"
set "NO_BROWSER=0"
if /I "%~1"=="-NoPause" set "NO_PAUSE=1"
if /I "%~2"=="-NoPause" set "NO_PAUSE=1"
if /I "%~1"=="-NoBrowser" set "NO_BROWSER=1"
if /I "%~2"=="-NoBrowser" set "NO_BROWSER=1"

REM ============================================================
REM  NousLink — автономный мост OpenCode -> nous/welcome
REM  Запускает gateway.js из этой папки (порт 8787).
REM ============================================================

set "ROOT=%~dp0"
set "DATA_ROOT=%LOCALAPPDATA%\NousLink\data"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\secure_data_dir.ps1" -Path "%DATA_ROOT%"
if errorlevel 1 (
  echo [ERROR] Не удалось защитить каталог данных: %DATA_ROOT%
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)
if not exist "%DATA_ROOT%\env.local.bat" if exist "%ROOT%env.local.bat" copy /Y "%ROOT%env.local.bat" "%DATA_ROOT%\env.local.bat" >nul
if exist "%DATA_ROOT%\env.local.bat" call "%DATA_ROOT%\env.local.bat"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
call "%ROOT%tools\ensure_admin_token.bat"
if errorlevel 1 (
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)
set "BOSS_HOST=127.0.0.1"
set "BOSS_PORT=8787"
set "GATEWAY=%ROOT%gateway.js"
set "SESSION=%DATA_ROOT%\nous-session.json"

if not exist "%GATEWAY%" (
  echo [ERROR] Не найден gateway.js: %GATEWAY%
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

set "NODE=%BOSS_NODE%"
if not defined NODE set "NODE=node"
"%NODE%" --version >nul 2>&1
if errorlevel 1 (
  if exist "C:\Program Files\nodejs\node.exe" (
    set "NODE=C:\Program Files\nodejs\node.exe"
  ) else (
    echo [ERROR] Node.js не найден. Укажите BOSS_NODE = полный путь к node.exe.
    if "%NO_PAUSE%"=="0" pause
    exit /b 1
  )
)

netstat -ano | findstr /c:":8787" | findstr /c:"LISTENING" >nul
if errorlevel 1 (
  echo [INFO] Запускаю NousLink gateway на 127.0.0.1:8787 ...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$exe=(Get-Command -Name '%NODE%' -ErrorAction Stop).Source; $script='%GATEWAY%'; $root='%ROOT%'; $data='%DATA_ROOT%'; $log=Join-Path $data 'logs\gateway-startup'; $out=$log+'.stdout.log'; $err=$log+'.stderr.log'; try { $p=Start-Process -FilePath $exe -ArgumentList ([char]34+$script+[char]34) -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -ErrorAction Stop; Start-Sleep -Seconds 2; $p.Refresh(); if ($p.HasExited) { [Console]::Error.WriteLine(('Node exited with code '+$p.ExitCode)); if (Test-Path -LiteralPath $err) { Get-Content -Tail 30 -LiteralPath $err | ForEach-Object { [Console]::Error.WriteLine($_) } }; exit 1 }; exit 0 } catch { [Console]::Error.WriteLine(('Could not start Node: '+$_.Exception.Message)); exit 1 }"
  if errorlevel 1 (
    echo [ERROR] Windows отказал в запуске Node.js. Проверьте путь BOSS_NODE и права на папку проекта.
    if "%NO_PAUSE%"=="0" pause
    exit /b 1
  )
  timeout /t 4 /nobreak >nul
) else (
  echo [INFO] Порт 8787 уже занят - проверяю работающий шлюз.
)

set "HEALTH="
for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "try { $h=Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 5; Write-Output ('status=' + $h.status + '; host=' + $h.host + '; challengeRequired=' + $h.challengeRequired) } catch { Write-Output 'status=offline; host=unknown; challengeRequired=false' }"`) do set "HEALTH=%%H"
echo [INFO] Health: !HEALTH!
echo !HEALTH! | findstr /c:"host=127.0.0.1" >nul
if errorlevel 1 (
  echo [ERROR] Gateway NousLink не ответил на проверку /health.
  echo [INFO] Проверьте logs\gateway.log и процесс, который слушает порт 8787.
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

if "%NO_BROWSER%"=="1" goto :after_browser
echo !HEALTH! | findstr /c:"challengeRequired=True" >nul
if not errorlevel 1 (
  set "CHALLENGE_URL="
  for /f "usebackq delims=" %%U in (`powershell -NoProfile -Command "$f='%SESSION%'; if (Test-Path $f) { try { (Get-Content $f -Raw -Encoding UTF8 ^| ConvertFrom-Json).challengeUrl } catch {} }"`) do set "CHALLENGE_URL=%%U"
  if defined CHALLENGE_URL (
    echo [INFO] Требуется проверка браузера, открываю страницу...
    start "" "!CHALLENGE_URL!"
  ) else (
    echo [WARN] Проверка нужна, URL не найден. Смотрите logs\gateway.log
    start "" "http://127.0.0.1:8787/health"
  )
) else (
  start "" "http://127.0.0.1:8787/health"
)

:after_browser
echo.
echo [INFO] Папка проекта: %ROOT%
echo [INFO] Модель в OpenCode: nousportal/nous/welcome
echo [INFO] Остановка: закройте окно консоли NousLink Gateway (8787).
echo [INFO] Данные хранятся в закрытом каталоге: %DATA_ROOT%
echo.
if "%NO_PAUSE%"=="0" pause
exit /b 0
