param([Parameter(Mandatory = $true)][string]$Path)

$ErrorActionPreference = 'Stop'
$resolvedPath = [IO.Path]::GetFullPath($Path)
New-Item -ItemType Directory -Force -Path $resolvedPath | Out-Null
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$system = '*S-1-5-18'

# Keep the private data directory limited to its owner and SYSTEM, and repair
# inherited ACLs on existing files so SQLite can open the database and WAL.
$aclOutput = & icacls.exe $resolvedPath '/inheritance:r' '/T' '/C' '/grant:r' "${identity}:(OI)(CI)F" "${system}:(OI)(CI)F" 2>&1
$aclExitCode = $LASTEXITCODE
if ($aclExitCode -ne 0 -or ($aclOutput -match 'Access is denied|Failed processing [1-9]')) {
  $aclOutput | ForEach-Object { [Console]::Error.WriteLine($_) }
  throw "Could not repair access permissions on $resolvedPath (icacls exit $aclExitCode). Run the restart BAT as the Windows account that owns this data."
}

# Флаги (OI)(CI) на файлах дают пустой DACL на некоторых сборках Windows.
# Явно выдаём обычный F каждому файлу: без этого сессия и env.local.bat
# становятся нечитаемыми для владельца.
foreach ($item in Get-ChildItem -LiteralPath $resolvedPath -Recurse -File) {
  $fileAcl = & icacls.exe $item.FullName '/grant:r' "${identity}:F" "${system}:F" 2>&1
  if ($LASTEXITCODE -ne 0 -or ($fileAcl -match 'Access is denied|Failed processing [1-9]')) {
    $fileAcl | ForEach-Object { [Console]::Error.WriteLine($_) }
    throw "Could not grant the current user access to $($item.FullName)."
  }
}

# SQLite files may have their own non-inheriting ACL. Repair each file first.
foreach ($name in @('nouslink.sqlite', 'nouslink.sqlite-wal', 'nouslink.sqlite-shm')) {
  $filePath = Join-Path $resolvedPath $name
  if (Test-Path -LiteralPath $filePath -PathType Leaf) {
    $fileAcl = & icacls.exe $filePath '/inheritance:r' '/grant:r' "${identity}:F" "${system}:F" 2>&1
    $fileAclExitCode = $LASTEXITCODE
    if ($fileAclExitCode -ne 0 -or ($fileAcl -match 'Access is denied|Failed processing [1-9]')) {
      $fileAcl | ForEach-Object { [Console]::Error.WriteLine($_) }
      throw "Could not grant the current user access to $filePath (icacls exit $fileAclExitCode)."
    }

    $attributes = [IO.File]::GetAttributes($filePath)
    if (($attributes -band [IO.FileAttributes]::ReadOnly) -ne 0) {
      try { [IO.File]::SetAttributes($filePath, $attributes -band (-bnot [IO.FileAttributes]::ReadOnly)) }
      catch { throw "Cannot clear the read-only attribute on ${filePath}: $($_.Exception.Message)" }
    }
  }
}

# Verify create/delete access before starting Node.js, without touching user data.
$probePath = Join-Path $resolvedPath ('.nouslink-write-check-' + [Guid]::NewGuid().ToString('N'))
try {
  $stream = [IO.File]::Open($probePath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  $stream.Dispose()
  [IO.File]::Delete($probePath)
} catch {
  if (Test-Path -LiteralPath $probePath) { Remove-Item -LiteralPath $probePath -Force -ErrorAction SilentlyContinue }
  throw "Data directory is not writable by ${identity}: $resolvedPath. $($_.Exception.Message)"
}