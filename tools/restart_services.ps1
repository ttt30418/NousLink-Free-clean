$ErrorActionPreference = 'Stop'
$gatewayStopped = $false
$tunnelStopped = $false
try {
  $rootPath = Split-Path -Parent $PSScriptRoot
  $gatewayPath = Join-Path $rootPath 'gateway.js'
  if ($env:NOUSBRIDGE_DATA_DIR) { $dataPath = $env:NOUSBRIDGE_DATA_DIR }
  elseif ($env:LOCALAPPDATA) { $dataPath = Join-Path $env:LOCALAPPDATA 'NousLink\data' }
  else { throw 'Data directory is not configured.' }
  $tunnelPidPath = Join-Path $dataPath 'logs\cloudflared.pid'
  $restartTunnel = $false

  $netstat = Join-Path $env:SystemRoot 'System32\netstat.exe'
  $listenerPids = @(& $netstat -ano -p tcp 2>$null | ForEach-Object {
    if ($_ -match '^\s*TCP\s+\S+:8787\s+\S+:0\s+\S+\s+(\d+)\s*$') { [int]$Matches[1] }
  } | Sort-Object -Unique)
  if ($listenerPids.Count -gt 0) {
    $listenerPid = [int]$listenerPids[0]
    $gatewayProcess = Get-Process -Id $listenerPid -ErrorAction Stop
    if ($gatewayProcess.ProcessName -ne 'node') { throw 'The verified NousLink listener is not a Node.js process.' }
    try { $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $listenerPid" -ErrorAction Stop }
    catch { throw "Cannot inspect gateway PID $listenerPid. Run restart_nouslink.bat as Administrator." }
    if (-not $processInfo.CommandLine -or $processInfo.CommandLine.IndexOf($gatewayPath, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
      throw 'Port 8787 is occupied by a process that is not this NousLink project. Nothing was stopped.'
    }
    try { Stop-Process -Id $listenerPid -Force -ErrorAction Stop }
    catch { throw "Cannot stop gateway PID $listenerPid. Run restart_nouslink.bat as Administrator." }
    $gatewayStopped = $true
    Start-Sleep -Milliseconds 500
  }

  if (Test-Path -LiteralPath $tunnelPidPath) {
    $rawPid = (Get-Content -LiteralPath $tunnelPidPath -Raw -ErrorAction SilentlyContinue).Trim()
    if ($rawPid -match '^\d+$') {
      $tunnelProcess = Get-Process -Id ([int]$rawPid) -ErrorAction SilentlyContinue
      if ($tunnelProcess -and $tunnelProcess.ProcessName -like 'cloudflared*') {
        try { Stop-Process -Id ([int]$rawPid) -Force -ErrorAction Stop }
        catch { throw "Cannot stop Cloudflare Tunnel PID $rawPid. Run restart_nouslink.bat as Administrator." }
        $tunnelStopped = $true
        $restartTunnel = $true
      }
    }
    if (-not $restartTunnel) { Remove-Item -LiteralPath $tunnelPidPath -Force -ErrorAction SilentlyContinue }
  }

  if ($restartTunnel) { exit 1 }
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  if ($gatewayStopped -or $tunnelStopped) { exit 3 }
  exit 2
}
