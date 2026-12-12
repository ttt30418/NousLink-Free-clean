param(
  [string]$Name = 'Cloudflare Tunnel Client',
  [switch]$Quick,
  [switch]$UpdateConfig,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'

$root      = Split-Path -Parent $PSScriptRoot
$dataRoot  = if ($env:NOUSBRIDGE_DATA_DIR) { $env:NOUSBRIDGE_DATA_DIR } elseif ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'NousLink\data' } else { Join-Path $env:USERPROFILE 'AppData\Local\NousLink\data' }
$logDir    = Join-Path $dataRoot 'logs'
$cfLog     = Join-Path $logDir 'cloudflared.log'
$cfErr     = Join-Path $logDir 'cloudflared.err.log'
$cfPidFile = Join-Path $logDir 'cloudflared.pid'
$keyFile   = Join-Path $dataRoot 'connect-key.json'
$pageFile  = Join-Path $dataRoot 'connect-details.html'
$template  = Join-Path $root 'connect\index.html'
$base      = 'http://127.0.0.1:8787'

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-JsonFile([string]$path, $obj) {
  $text = $obj | ConvertTo-Json -Depth 8
  $enc = New-Object System.Text.UTF8Encoding($false)
  $tmp = $path + '.tmp'
  [IO.File]::WriteAllText($tmp, $text, $enc)
  Move-Item -LiteralPath $tmp -Destination $path -Force
}

function Test-Gateway {
  try {
    $health = Invoke-RestMethod "$base/health" -TimeoutSec 3
    if ($health.host -ne '127.0.0.1' -or [int]$health.port -ne 8787 -or $health.model -ne 'nous/welcome' -or $health.localAccessEnabled -ne $false) { return $false }
    $auth = @{ Authorization = "Bearer $env:BOSS_ADMIN_TOKEN" }
    $admin = Invoke-RestMethod "$base/admin/env" -Headers $auth -TimeoutSec 3
    return ($admin.adminTokenConfigured -eq $true)
  } catch { return $false }
}

function Start-Gateway([string]$nodeBin) {
  $gateway = Join-Path $root 'gateway.js'
  Start-Process -FilePath $nodeBin -ArgumentList ('"' + $gateway + '"') -WorkingDirectory $root -WindowStyle Hidden | Out-Null
  for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 500; if (Test-Gateway) { return $true } }
  return $false
}

function Read-LogText([string]$f) {
  if (-not (Test-Path $f)) { return '' }
  try {
    $fs = [IO.File]::Open($f, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try { $sr = New-Object IO.StreamReader($fs); return $sr.ReadToEnd() }
    finally { $sr.Dispose(); $fs.Dispose() }
  } catch { return '' }
}

Write-Host '[1/5] Проверяю Node.js...'
$node = $env:BOSS_NODE
if (-not $node) { $c = Get-Command node -ErrorAction SilentlyContinue; if ($c) { $node = $c.Source } }
if (-not $node -and (Test-Path 'C:\Program Files\nodejs\node.exe')) { $node = 'C:\Program Files\nodejs\node.exe' }
if (-not $node) { throw 'Node.js не найден. Укажите BOSS_NODE в env.local.bat.' }

Write-Host '[2/5] Проверяю шлюз...'
if (-not (Test-Gateway)) {
  Write-Host '      Запускаю gateway.js ...'
  if (-not (Start-Gateway $node)) { throw "Шлюз не поднялся. См. $logDir\gateway.log." }
}
if (-not (Test-Gateway)) { throw "Шлюз не поднялся. См. $logDir\gateway.log." }

Write-Host '[3/5] Ищу cloudflared...'
$cf = $env:CLOUDFLARED_EXE
if (-not $cf) { $c = Get-Command cloudflared -ErrorAction SilentlyContinue; if ($c) { $cf = $c.Source } }
if (-not $cf) {
  foreach ($p in @((Join-Path $root 'cloudflared.exe'), 'C:\Tools\cloudflared\cloudflared.exe', (Join-Path $env:USERPROFILE 'cloudflared.exe'))) {
    if (Test-Path $p) { $cf = $p; break }
  }
}
if (-not $cf) {
  Write-Host '      cloudflared не установлен. Скачиваю официальный релиз Cloudflare...'
  $downloadDir = Join-Path $env:LOCALAPPDATA 'NousLink\bin'
  New-Item -ItemType Directory -Force -Path $downloadDir | Out-Null
  $cf = Join-Path $downloadDir 'cloudflared-windows-amd64.exe'
  $apiUrl = 'https://api.github.com/repos/cloudflare/cloudflared/releases/latest'
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'NousLink-Setup' } -TimeoutSec 30
    $asset = @($release.assets | Where-Object { $_.name -eq 'cloudflared-windows-amd64.exe' }) | Select-Object -First 1
    $hashMatch = [regex]::Match([string]$release.body, '(?im)^cloudflared-windows-amd64\.exe:\s*([a-f0-9]{64})\s*$')
    if (-not $asset -or -not $hashMatch.Success) { throw 'GitHub release has no Windows binary or published SHA-256 checksum.' }

    Remove-Item $cf -Force -ErrorAction SilentlyContinue
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $cf -UseBasicParsing -TimeoutSec 180
    $expectedHash = $hashMatch.Groups[1].Value.ToLowerInvariant()
    $actualHash = (Get-FileHash -Path $cf -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
      Remove-Item $cf -Force -ErrorAction SilentlyContinue
      throw 'SHA-256 mismatch: downloaded file did not match the official release checksum.'
    }
    Write-Host "      Проверка SHA-256 пройдена; версия: $($release.tag_name)"
  } catch {
    throw ('Не удалось безопасно установить cloudflared: ' + $_.Exception.Message + '. Скачайте cloudflared-windows-amd64.exe с https://github.com/cloudflare/cloudflared/releases/latest и задайте CLOUDFLARED_EXE.')
  }
}

# Если ранее запущенный туннель ещё жив — останавливаем, чтобы не держать два.
if (Test-Path $cfPidFile) {
  $oldPid = (Get-Content $cfPidFile -Raw).Trim()
  $oldProc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
  if ($oldProc) { Stop-Process -Id $oldPid -Force; Write-Host "      Остановлен старый туннель PID $oldPid" }
}

Remove-Item $cfLog, $cfErr -ErrorAction SilentlyContinue

$cfgFile = Join-Path $env:USERPROFILE '.cloudflared\config.yml'
$useNamed = (-not $Quick) -and (Test-Path $cfgFile) -and ((Get-Content $cfgFile -Raw) -match '(?m)^\s*tunnel:\s*\S+')
$mode = if ($useNamed) { 'named' } else { 'quick' }

Write-Host "[4/5] Запускаю туннель ($mode)..."
if ($useNamed) {
  $cfArgs = @('tunnel', 'run')
} else {
  $cfArgs = @('tunnel', '--url', "$base")
}
$tunnel = Start-Process -FilePath $cf -ArgumentList $cfArgs -RedirectStandardOutput $cfLog -RedirectStandardError $cfErr -WorkingDirectory $root -WindowStyle Hidden -PassThru
[IO.File]::WriteAllText($cfPidFile, [string]$tunnel.Id, (New-Object System.Text.UTF8Encoding($false)))

$publicUrl = ''
if ($useNamed) {
  Start-Sleep -Seconds 2
  $m = [regex]::Match((Get-Content $cfgFile -Raw), '(?m)^\s*hostname:\s*(\S+)')
  if ($m.Success) { $publicUrl = 'https://' + $m.Groups[1].Value }
  $tunnel.Refresh()
  if ($tunnel.HasExited) { throw ('cloudflared завершился: ' + (Read-LogText $cfErr)) }
} else {
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    $text = ''
    foreach ($f in @($cfLog, $cfErr)) { $text += Read-LogText $f }
    $m = [regex]::Match($text, 'https://[a-zA-Z0-9-]+\.trycloudflare\.com')
    if ($m.Success) { $publicUrl = $m.Value; break }
    $tunnel.Refresh()
    if ($tunnel.HasExited) { break }
  }
}
if (-not $publicUrl) { throw 'Не удалось получить публичный адрес. См. logs\cloudflared.err.log' }
Write-Host "      Адрес: $publicUrl"

Write-Host '[5/5] Готовлю ключ и открываю страницу...'
$apiKey = $null
$keyId = $null
if (Test-Path $keyFile) {
  try { $old = Get-Content $keyFile -Raw | ConvertFrom-Json; $apiKey = $old.apiKey; $keyId = $old.keyId } catch {}
}
$account = $null
if ($apiKey) {
  try { $account = Invoke-RestMethod "$base/account" -Headers @{ Authorization = "Bearer $apiKey" } -TimeoutSec 5 } catch { $account = $null }
}
if (-not $account) {
  $regBody = @{ name = $Name; plan = 'free' } | ConvertTo-Json -Compress
  $adminHeaders = @{ Authorization = "Bearer $env:BOSS_ADMIN_TOKEN" }
  $reg = Invoke-RestMethod "$base/admin/key/create" -Method POST -Headers $adminHeaders -ContentType 'application/json' -Body $regBody -TimeoutSec 10
  $apiKey = $reg.apiKey
  $keyId = $reg.keyId
  Write-JsonFile $keyFile @{ apiKey = $apiKey; keyId = $keyId; createdAt = (Get-Date).ToUniversalTime().ToString('o') }
  $account = Invoke-RestMethod "$base/account" -Headers @{ Authorization = "Bearer $apiKey" } -TimeoutSec 5
}

$payload = @{
  publicUrl      = $publicUrl
  apiKey         = $apiKey
  keyId          = $keyId
  model          = 'nous/welcome'
  plan           = $account.plan
  planName       = $account.planName
  tunnelMode     = $mode
  updatedAt      = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  requestsPerDay = [int]$account.requestsPerDay
  usedToday      = [int]$account.usedToday
  remainingRequests = [int]$account.remainingRequests
}
Write-JsonFile (Join-Path $dataRoot 'connect-data.json') $payload
# Build a local, standalone page so this works independently of the
# /connect route in the currently running gateway process.
$pageHtml = [IO.File]::ReadAllText($template, [Text.Encoding]::UTF8)
$embeddedJson = $payload | ConvertTo-Json -Depth 8 -Compress
$embeddedJson = $embeddedJson.Replace('<', '\u003c').Replace('>', '\u003e').Replace('&', '\u0026')
$marker = 'var EMBEDDED_DATA=null;'
if (-not $pageHtml.Contains($marker)) { throw 'Connect page template marker is missing.' }
$pageHtml = $pageHtml.Replace($marker, 'var EMBEDDED_DATA=' + $embeddedJson + ';')
$pageTmp = $pageFile + '.tmp'
[IO.File]::WriteAllText($pageTmp, $pageHtml, (New-Object System.Text.UTF8Encoding($false)))
Move-Item -LiteralPath $pageTmp -Destination $pageFile -Force

if ($UpdateConfig) {
  $cfgPath = Join-Path $root 'config.json'
  $cfgObj = Get-Content $cfgPath -Raw | ConvertFrom-Json
  $cfgObj.publicBaseUrl = $publicUrl
  $cfgObj.returnUrl = $publicUrl + '/success'
  $cfgObj.successUrl = $publicUrl + '/success'
  Write-JsonFile $cfgPath $cfgObj
  Write-Host '      config.json обновлён публичным адресом'
}

if (-not $NoBrowser) { Start-Process -FilePath $pageFile }
Write-Host ''
if ($NoBrowser) { Write-Host "Готово. Откройте файл $pageFile вручную." }
else { Write-Host 'Готово. Локальный файл с данными открыт в браузере.' }
Write-Host "Публичный адрес: $publicUrl/v1"
Write-Host "API-ключ и адрес сохранены в локальном файле: $pageFile"
Write-Host 'Чтобы остановить туннель: stop_cloudflare_tunnel.bat'

