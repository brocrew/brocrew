$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'GitHub-hosted Windows only'
}
$kit = Join-Path $env:GITHUB_WORKSPACE 'landed-walk'
$root = Join-Path $env:RUNNER_TEMP 'landed-root'
$proof = Join-Path $env:RUNNER_TEMP 'evidence'
if ($env:WALK_FEATURES -eq 'local-retry') {
  $env:WALK_ROOT = $root
  $env:WALK_EVIDENCE = $proof
  $env:WALK_DISK = Join-Path $root 'workspace'
  New-Item -ItemType Directory -Force $root, $proof, $env:WALK_DISK | Out-Null
  $bash = 'C:/Program Files/Git/bin/bash.exe'
  & $bash (Join-Path $kit 'run-native.sh')
  if ($LASTEXITCODE -ne 0) { throw "The packaged walk returned $LASTEXITCODE" }
  exit 0
}
$guest = Join-Path $root 'guest'
$prefix = "landed-walk-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"
New-Item -ItemType Directory -Force $root, $proof, $guest | Out-Null
$linuxRoot = (wsl -d Ubuntu-24.04 -u root -- wslpath -a ($guest.Replace([char]92, [char]47))).Trim()
$linuxProof = (wsl -d Ubuntu-24.04 -u root -- wslpath -a ($proof.Replace([char]92, [char]47))).Trim()
$linuxKit = (wsl -d Ubuntu-24.04 -u root -- wslpath -a ((Join-Path $kit 'guest').Replace([char]92, [char]47))).Trim()
$sshConfig = Join-Path (Join-Path $env:USERPROFILE '.ssh') 'config'
$hadSshConfig = Test-Path -LiteralPath $sshConfig
if ($hadSshConfig) { Copy-Item -LiteralPath $sshConfig -Destination (Join-Path $root 'ssh-config-before') }
$driveInUse = (Get-PSDrive -PSProvider FileSystem).Name
$letter = @('R','S','T','U','V','W','X','Y','Z').Where({ $_ -notin $driveInUse }, 'First', 1)[0]
if (-not $letter) { throw 'No unused letter for the disposable volume' }
$volume = "${letter}:\"
$disk = Join-Path $root 'landed-volume.vhd'
$commands = Join-Path $root 'volume.txt'
@(
  "create vdisk file=`"$disk`" maximum=768 type=expandable",
  "select vdisk file=`"$disk`"",
  'attach vdisk',
  'create partition primary',
  'format fs=ntfs label=WalkFixture quick',
  "assign letter=$letter"
) | Set-Content -Encoding ascii $commands
$keeper = $null
try {
  diskpart.exe /s $commands | Out-File (Join-Path $proof 'disk-setup.log')
  $v = Get-Volume -DriveLetter $letter
  if ($v.FileSystemLabel -ne 'WalkFixture' -or $v.Size -ge 1GB) { throw 'The isolated disk is not ready' }
  $env:GITHUB_RUN_ID | Set-Content -NoNewline -Encoding ascii (Join-Path $volume 'disposable-volume.txt')

  wsl -d Ubuntu-24.04 -u root -- bash -c "printf '[network]\ngenerateHosts=false\ngenerateResolvConf=false\n[boot]\nsystemd=true\n' > /etc/wsl.conf; rm -f /etc/resolv.conf; printf 'nameserver 1.1.1.1\n' > /etc/resolv.conf"
  if ($LASTEXITCODE) { throw 'WSL configuration failed' }
  wsl --shutdown
  $keeper = Start-Process wsl.exe -ArgumentList '-d', 'Ubuntu-24.04', '-u', 'root', '--', 'sleep', '5400' -WindowStyle Hidden -PassThru
  Start-Sleep 15
  wsl -d Ubuntu-24.04 -u root -- bash -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -qq -y docker.io nodejs curl openssh-client >/dev/null && systemctl start docker && docker info --format "{{.ServerVersion}}"'
  if ($LASTEXITCODE) { throw 'The isolated container host failed' }
  $ip = (wsl -d Ubuntu-24.04 -u root -- hostname -I).Trim().Split(' ')[0]
  $nativeGuest = $guest.Replace([char]92, [char]47)
  wsl -d Ubuntu-24.04 -u root -- env GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted WALK_RELAY_SYSTEMD=true "WALK_NATIVE_ROOT=$nativeGuest" "WALK_SSH_HOST=$ip" bash "$linuxKit/servers.sh" $linuxKit $linuxRoot $linuxProof $prefix
  if ($LASTEXITCODE) { throw 'The disposable server could not be prepared' }
  wsl -d Ubuntu-24.04 -u root -- curl --fail --silent http://127.0.0.1:2300/state
  if ($LASTEXITCODE) { throw 'The relay did not survive the WSL setup command' }

  wsl -d Ubuntu-24.04 -u root -- bash "$linuxKit/stage-guest.sh" "$linuxRoot" "$prefix-a"
  if ($LASTEXITCODE) { throw 'The Linux stand-in program could not be staged' }
  $ssh = Join-Path $env:USERPROFILE '.ssh'
  New-Item -ItemType Directory -Force $ssh | Out-Null
  Copy-Item (Join-Path (Join-Path $guest 'ssh') 'config') (Join-Path $ssh 'config') -Force
  $identity = Join-Path (Join-Path $guest 'ssh') 'id'
  icacls $identity /inheritance:r /grant:r "$($env:USERNAME):(R)" | Out-Null
  & C:\Windows\System32\OpenSSH\ssh.exe -o BatchMode=yes 'shelf-a' hostname
  if ($LASTEXITCODE) { throw 'The test SSH connection failed' }
  $env:WALK_FOLDER_SERVER = 'shelf-a'
  $env:WALK_FOLDER_CONTROL = 'shelf-a'
  $env:WALK_ROOT = $root
  $env:WALK_EVIDENCE = $proof
  $env:WALK_DISK = $volume
  $env:WALK_REMOTE_RELAY = "http://${ip}:2300"
  $env:PATH = "C:\Windows\System32\OpenSSH;$env:PATH"
  if (Get-Command Set-DisplayResolution -ErrorAction SilentlyContinue) {
    Set-DisplayResolution -Width 1440 -Height 900 -Force -ErrorAction SilentlyContinue
  }
  $bash = 'C:/Program Files/Git/bin/bash.exe'
  if (-not (Test-Path $bash)) { throw 'Git Bash is unavailable' }
  & $bash (Join-Path $kit 'run-native.sh')
  $walkExit = $LASTEXITCODE
} finally {
  if ($keeper) {
    wsl -d Ubuntu-24.04 -u root -- docker exec "$prefix-a" cat /var/log/walk-model.log | Out-File (Join-Path $proof 'server-model.log')
    wsl -d Ubuntu-24.04 -u root -- env GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted WALK_RELAY_SYSTEMD=true bash "$linuxKit/servers.sh" $linuxKit $linuxRoot $linuxProof $prefix down
    Stop-Process -Id $keeper.Id -ErrorAction SilentlyContinue
  }
  if ($hadSshConfig) {
    Copy-Item -LiteralPath (Join-Path $root 'ssh-config-before') -Destination $sshConfig -Force
  } elseif (Test-Path -LiteralPath $sshConfig) {
    Remove-Item -LiteralPath $sshConfig -Force
  }
  if (Test-Path -LiteralPath $disk) {
    @("select vdisk file=`"$disk`"", 'detach vdisk') | Set-Content -Encoding ascii $commands
    diskpart.exe /s $commands | Out-File (Join-Path $proof 'disk-detach.log')
  }
}
if ($walkExit -ne 0) { throw "The packaged walk returned $walkExit" }
