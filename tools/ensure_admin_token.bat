@echo off
REM ============================================================
REM  Avtogeneratsiya BOSS_ADMIN_TOKEN, esli on ne zadan ili koroche 32 simvolov.
REM  Ozhidaet peremennuyu DATA_ROOT. Token sokhranyaetsya v
REM  DATA_ROOT\env.local.bat i vyvoditsya v konsol odin raz.
REM ============================================================

if not defined DATA_ROOT (
  echo [WARN] DATA_ROOT ne zadan - generatsiya propushchena.
  exit /b 0
)

set "AUTHTOKEN_LEN=0"
for /f %%L in ('powershell -NoProfile -Command "if($env:BOSS_ADMIN_TOKEN){$env:BOSS_ADMIN_TOKEN.Length}else{0}"') do set "AUTHTOKEN_LEN=%%L"
if "%AUTHTOKEN_LEN%"=="" set "AUTHTOKEN_LEN=0"
if %AUTHTOKEN_LEN% GEQ 32 exit /b 0

for /f "usebackq delims=" %%T in (`powershell -NoProfile -Command "$p='%DATA_ROOT%\env.local.bat'; $r=[Security.Cryptography.RandomNumberGenerator]::Create(); $b=New-Object byte[] 32; $r.GetBytes($b); $r.Dispose(); $t='boss_'+[Convert]::ToBase64String($b).Replace('+','-').Replace('/','_').TrimEnd('='); if([string]::IsNullOrEmpty($t)){Write-Error 'Token generation failed'; exit 1}; $q=[char]34; $lines=@(); if(Test-Path $p){$lines=@([IO.File]::ReadAllLines($p))}; $idx=-1; for($i=0;$i -lt $lines.Count;$i++){if($lines[$i] -match '^\s*set\s+.*BOSS_ADMIN_TOKEN\s*='){$idx=$i;break}}; $line='set '+$q+'BOSS_ADMIN_TOKEN='+$t+$q; if($idx -ge 0){$lines[$idx]=$line}else{$lines+=$line}; [IO.File]::WriteAllLines($p,$lines,(New-Object Text.UTF8Encoding($false))); Write-Output $t"`) do set "BOSS_ADMIN_TOKEN=%%T"

if not defined BOSS_ADMIN_TOKEN (
  echo [ERROR] Ne udalos sgenerirovat BOSS_ADMIN_TOKEN.
  exit /b 1
)
echo [INFO] BOSS_ADMIN_TOKEN sgenerirovan i sokhranyon v %DATA_ROOT%\env.local.bat
echo [INFO] Sokhranite ego dlya vkhoda v /admin: %BOSS_ADMIN_TOKEN%
exit /b 0
