@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
title NousLink - polnyi zapusk

REM ============================================================
REM  NousLink: odin fail dlya polnogo zapuska.
REM  1) gotovit katalog dannykh i env.local.bat
REM  2) nastroivaet globalnyi OpenCode config (model nous/welcome)
REM  3) podnimaet shlyuz 127.0.0.1:8787 (esli uzhe net)
REM  4) proveryaet health i otkryvaet browserchallenge, esli nuzhen
REM  5) zapuskaet OpenCode CLI (TUI ili odnorazovyi zapros)
REM
REM  Flagi: -NoOpenCode  tolko shlyuz, bez OpenCode
REM         -NoBrowser   ne otkryvat stranitsy
REM         -NoPause     ne zhdat nakhatiya klavishi v kontse
REM         -Dir "put"   papka dlya OpenCode
REM  Lyubye drugie argumenty peredayutsya v `opencode run` vmeste s modelyu.
REM ============================================================

set "ROOT=%~dp0"
set "NO_OPENCODE=0"
set "NO_BROWSER=0"
set "NO_PAUSE=0"
set "OPENCODE_DIR="
set "PROMPT_ARGS="

:parse_args
if "%~1"=="" goto :args_done
if /I "%~1"=="-NoOpenCode" set "NO_OPENCODE=1" & shift & goto :parse_args
if /I "%~1"=="-NoBrowser" set "NO_BROWSER=1" & shift & goto :parse_args
if /I "%~1"=="-NoPause" set "NO_PAUSE=1" & shift & goto :parse_args
if /I "%~1"=="-Dir" (
  set "OPENCODE_DIR=%~2"
  shift
  shift
  goto :parse_args
)
set "PROMPT_ARGS=%PROMPT_ARGS% %~1"
shift
goto :parse_args
:args_done

REM -NoBrowser otklyuchaet avto-otkrytie brauzera i v samom shlyuze.
if "%NO_BROWSER%"=="1" set "BOSS_NO_BROWSER=1"

echo ============================================================
echo  NousLink / OpenCode - polnyi zapusk odnim failom
echo ============================================================
echo.

REM --- 1. Katalog dannykh i peremennye okruzheniya ---
set "DATA_ROOT=%LOCALAPPDATA%\NousLink\data"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
if not exist "%DATA_ROOT%" mkdir "%DATA_ROOT%" >nul 2>&1
if not exist "%DATA_ROOT%\logs" mkdir "%DATA_ROOT%\logs" >nul 2>&1
if not exist "%DATA_ROOT%\env.local.bat" if exist "%ROOT%env.local.bat" copy /Y "%ROOT%env.local.bat" "%DATA_ROOT%\env.local.bat" >nul
if exist "%DATA_ROOT%\env.local.bat" call "%DATA_ROOT%\env.local.bat"
if defined NOUSBRIDGE_DATA_DIR set "DATA_ROOT=%NOUSBRIDGE_DATA_DIR%"
set "BOSS_HOST=127.0.0.1"
set "BOSS_PORT=8787"
echo [1/5] Dannye: %DATA_ROOT%
call "%ROOT%tools\ensure_admin_token.bat"
if errorlevel 1 goto :fail

REM --- 2. Globalnyi OpenCode config: provider nousportal + model nous/welcome ---
echo [2/5] Proveryayu globalnyi OpenCode config...
powershell -NoProfile -Command "$p=Join-Path $env:USERPROFILE '.config\opencode\opencode.json'; $dir=Split-Path $p; if(-not (Test-Path $dir)){New-Item -ItemType Directory -Path $dir -Force|Out-Null}; $need=$false; if(Test-Path $p){ $raw=Get-Content $p -Raw; if($raw -notmatch 'nousportal'){$need=$true; $c=$raw|ConvertFrom-Json; if(-not $c.providers){$c|Add-Member -NotePropertyName providers -NotePropertyValue ([pscustomobject]@{}) -Force} } } else { $need=$true; $c=[pscustomobject]@{ '$schema'='https://opencode.ai/config.json'; providers=[pscustomobject]@{} } }; if($need){ $prov=[pscustomobject]@{ name='Nous Portal'; package='@opencode/ai/providers/openai-compatible'; settings=[pscustomobject]@{ baseURL='http://127.0.0.1:8787/v1'; apiKey='local-gateway' }; models=[pscustomobject]@{ 'nous/welcome'=[pscustomobject]@{ modelID='nous/welcome'; name='Nous Welcome'; capabilities=[pscustomobject]@{ tools=$true; input=@('text'); output=@('text') }; limit=[pscustomobject]@{ context=128000; output=8192 } } } }; $c.providers|Add-Member -NotePropertyName nousportal -NotePropertyValue $prov -Force; $json=$c|ConvertTo-Json -Depth 12; [IO.File]::WriteAllText($p,$json,(New-Object Text.UTF8Encoding($false))); Write-Output '  Global config sozdan/dopolnen: nousportal/nous/welcome' } else { Write-Output '  Global config uzhe soderzhit nousportal' }"
if errorlevel 1 (
  echo [ERROR] Ne udalos nastroit globalnyi OpenCode config.
  goto :fail
)

REM --- 3. Node.js i shlyuz ---
set "NODE=%BOSS_NODE%"
if not defined NODE (
  for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"
)
if not defined NODE if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"
if not defined NODE (
  echo [ERROR] Node.js ne naden. Ukazhite BOSS_NODE = polnyi put k node.exe.
  goto :fail
)
"%NODE%" --version >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js ne zapuskaetsya: %NODE%
  goto :fail
)

set "GATEWAY_STATE="
for /f "usebackq delims=" %%S in (`powershell -NoProfile -Command "try{$h=Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 2; if($h.ok -and $h.host -eq '127.0.0.1' -and [int]$h.port -eq 8787){Write-Output 'OK'}else{Write-Output 'OTHER'}}catch{Write-Output 'WAIT'}"`) do set "GATEWAY_STATE=%%S"

if /I "!GATEWAY_STATE!"=="OTHER" (
  echo [ERROR] Port 8787 zanyat drugim serverom. Ostanovite ego i povtorite.
  goto :fail
)
if /I "!GATEWAY_STATE!"=="WAIT" (
  echo [3/5] Zapuskayu shlyuz na 127.0.0.1:8787 ...
  powershell -NoProfile -Command "$exe=(Get-Command -Name '%NODE%' -ErrorAction Stop).Source; $script='%ROOT%gateway.js'; $out='%DATA_ROOT%\logs\gateway-startup.stdout.log'; $err='%DATA_ROOT%\logs\gateway-startup.stderr.log'; try { $p=Start-Process -FilePath $exe -ArgumentList ([char]34+$script+[char]34) -WorkingDirectory '%ROOT%' -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -ErrorAction Stop; Start-Sleep -Seconds 2; $p.Refresh(); if($p.HasExited){ [Console]::Error.WriteLine('Node exited with code '+$p.ExitCode); exit 1 }; exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }"
  if errorlevel 1 (
    echo [ERROR] Ne udalos zapustit shlyuz. Smotrite %DATA_ROOT%\logs\gateway-startup.stderr.log
    goto :fail
  )
) else (
  echo [3/5] Shlyuz uzhe rabotaet.
)

REM --- 4. Ozhidanie gotovnosti i browserchallenge ---
echo [4/5] Zhdu /health ...
set "READY=0"
for /L %%I in (1,1,30) do (
  call :check_health
  if "!HEALTH_STATE!"=="OK" (
    set "READY=1"
    goto :health_ok
  )
  if "!HEALTH_STATE!"=="OTHER" goto :health_other
  timeout /t 1 /nobreak >nul
)
echo [ERROR] Shlyuz ne otvetil za 30 sekund.
goto :fail

:health_other
echo [ERROR] Na 8787 otvechaet ne lokalnyi NousLink.
goto :fail

:health_ok
echo [OK] Shlyuz gotov.

set "CHALLENGE_REQUIRED=false"
for /f "usebackq delims=" %%C in (`powershell -NoProfile -Command "try{$h=Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 3; Write-Output ([string]$h.challengeRequired).ToLowerInvariant()}catch{Write-Output 'false'}"`) do set "CHALLENGE_REQUIRED=%%C"
if /I "!CHALLENGE_REQUIRED!"=="true" (
  set "CHALLENGE_URL="
  for /f "usebackq delims=" %%U in (`node -e "try{const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));process.stdout.write(j.challengeUrl||'')}catch(e){}" "%DATA_ROOT%\nous-session.json"`) do set "CHALLENGE_URL=%%U"
  echo [WARN] Nous trebuet browsercheck. Zavershite ego v brauzere, zatem povtorite zapros.
  if defined CHALLENGE_URL (
    if "%NO_BROWSER%"=="0" start "" "!CHALLENGE_URL!"
  )
)

if "%NO_BROWSER%"=="0" start "" "http://127.0.0.1:8787/"

REM --- 5. OpenCode CLI ---
if "%NO_OPENCODE%"=="1" (
  echo [5/5] OpenCode propushchen po flagu -NoOpenCode.
  echo Model vybrana globalno: nousportal/nous/welcome  ^(/models^)
  goto :done
)

set "CLI=%OPENCODE_CLI%"
if not defined CLI (
  for /f "delims=" %%P in ('where opencode 2^>nul') do if not defined CLI set "CLI=%%P"
)
if not defined CLI (
  for /f "delims=" %%P in ('dir /s /b "%APPDATA%\ai.opencode.desktop\cli\opencode-cli.exe" 2^>nul') do if not defined CLI set "CLI=%%P"
)
if not defined CLI (
  echo [ERROR] OpenCode CLI ne naden. Zapushchen tolko shlyuz.
  echo         Ukazhite OPENCODE_CLI ili ustanovite OpenCode.
  goto :done
)

if defined OPENCODE_DIR (
  if exist "%OPENCODE_DIR%" (
    echo [5/5] OpenCode v papke: %OPENCODE_DIR%
    pushd "%OPENCODE_DIR%"
  ) else (
    echo [WARN] Papka ne nadeena: %OPENCODE_DIR%. Zapuskayu v tekushchei.
  )
)
if defined PROMPT_ARGS (
  echo [5/5] Odnorazovyi zapros, model nousportal/nous/welcome
  "!CLI!" run --model nousportal/nous/welcome !PROMPT_ARGS!
) else (
  echo [5/5] Zapuskayu OpenCode TUI. Model: /models -^> Nous Portal -^> Nous Welcome
  "!CLI!"
)
if defined OPENCODE_DIR popd

goto :done

:check_health
set "HEALTH_STATE=WAIT"
for /f "usebackq delims=" %%S in (`powershell -NoProfile -Command "try{$h=Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 2; if($h.ok -and $h.host -eq '127.0.0.1' -and [int]$h.port -eq 8787){Write-Output 'OK'}else{Write-Output 'OTHER'}}catch{Write-Output 'WAIT'}"`) do set "HEALTH_STATE=%%S"
exit /b 0

:fail
echo.
echo [ERROR] Zapusk prekrashchen.
if "%NO_PAUSE%"=="0" pause
exit /b 1

:done
echo.
echo [OK] Vse gotovo.
if "%NO_PAUSE%"=="0" pause
exit /b 0
