$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted runner only' }
if (-not (Get-Command New-SmbMapping).Parameters.ContainsKey('TcpPort')) { throw 'No custom SMB client port' }
if (Test-Path 'X:\') { throw 'Drive already in use' }
$fixture = Join-Path $env:RUNNER_TEMP 'shown-share-fixture'
$export = New-Item -ItemType Directory (Join-Path $fixture 'export') -Force
Set-Content (Join-Path $export.FullName 'control.md') 'Mounted fixture'
Set-Content (Join-Path $export.FullName 'uncached.md') 'Uncached mounted fixture'
foreach ($i in 1..3) {
  Set-Content (Join-Path $export.FullName "uncached-$i.md") 'Uncached mounted fixture'
}
$share = 'shown-files-probe'
$auth = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$pause = Join-Path $fixture 'paused'
$held = Join-Path $fixture 'held'
$ready = Join-Path $fixture 'ready'
$mapped = $false
$proxy = $null
try {
  New-SmbShare -Name $share -Path $export.FullName -ReadAccess $auth -CachingMode None | Out-Null
  $proxy = Start-Process node -ArgumentList @('.github/shown-files-probe/proxy.mjs', '445', ('"' + $pause + '"'), ('"' + $held + '"'), ('"' + $ready + '"')) -PassThru
  for ($i = 0; $i -lt 20 -and -not (Test-Path $ready); $i++) { Start-Sleep -Milliseconds 250 }
  New-SmbMapping -LocalPath 'X:' -RemotePath "\\127.0.0.1\$share" -TcpPort 35449 -Persistent $false | Out-Null
  $mapped = $true
  if ((Get-Content 'X:\control.md') -ne 'Mounted fixture') { throw 'Could not read the control file from the SMB drive' }
  Get-SmbMapping -LocalPath 'X:' | Format-Table LocalPath,Status
  $env:SHOWN_PROBE = 'share'
  $env:SHOWN_REMOTE = 'X:\'
  $env:SHOWN_PAUSE = $pause
  $env:SHOWN_HELD = $held
  pnpm exec vitest run --project desktop apps/desktop/test/shown-files-hosted.probe.test.ts
  if ($LASTEXITCODE -ne 0) { throw "Probe failed: $LASTEXITCODE" }
} finally {
  if (Test-Path $pause) { Remove-Item $pause }
  if ($mapped) { Remove-SmbMapping -LocalPath 'X:' -Force }
  if ($null -ne $proxy -and -not $proxy.HasExited) { Stop-Process -Id $proxy.Id }
  if (Get-SmbShare -Name $share -ErrorAction SilentlyContinue) { Remove-SmbShare -Name $share -Force }
}
