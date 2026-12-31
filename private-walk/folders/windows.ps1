$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted runners only' }
$repo = $env:GITHUB_WORKSPACE
$kit = Join-Path $repo 'private-walk\folders'
$root = Join-Path $env:RUNNER_TEMP 'servers-walk-windows'
$proof = Join-Path $env:RUNNER_TEMP 'servers-walk-evidence'
$prefix = "walk-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"
New-Item -ItemType Directory -Force $root, $proof | Out-Null
$linuxRoot = (wsl -d Ubuntu-24.04 -u root -- wslpath -a ($root.Replace('\','/'))).Trim()
$linuxProof = (wsl -d Ubuntu-24.04 -u root -- wslpath -a ($proof.Replace('\','/'))).Trim()
$linuxKit = (wsl -d Ubuntu-24.04 -u root -- wslpath -a ($kit.Replace('\','/'))).Trim()
$sshConfig = Join-Path $env:USERPROFILE '.ssh\config'
$hadSshConfig = Test-Path -LiteralPath $sshConfig
if ($hadSshConfig) { Copy-Item -LiteralPath $sshConfig -Destination (Join-Path $root 'ssh-config-before') }
try {
  wsl -d Ubuntu-24.04 -u root -- bash -c "printf '[network]\ngenerateHosts=false\ngenerateResolvConf=false\n[boot]\nsystemd=true\n' > /etc/wsl.conf; rm -f /etc/resolv.conf; printf 'nameserver 1.1.1.1\n' > /etc/resolv.conf"
  if ($LASTEXITCODE) { throw 'WSL configuration failed' }
  wsl --shutdown
  $keeper = Start-Process wsl.exe -ArgumentList '-d', 'Ubuntu-24.04', '-u', 'root', '--', 'sleep', '7200' -WindowStyle Hidden -PassThru
  Start-Sleep 15
  wsl -d Ubuntu-24.04 -u root -- bash -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -qq -y docker.io nodejs curl openssh-client >/dev/null && systemctl start docker && docker info --format "{{.ServerVersion}}"'
  if ($LASTEXITCODE) { throw 'The isolated container host failed' }
  $ip = (wsl -d Ubuntu-24.04 -u root -- hostname -I).Trim().Split(' ')[0]
  $nativeRoot = $root.Replace('\','/')
  wsl -d Ubuntu-24.04 -u root -- env GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted WALK_RELAY_SYSTEMD=true "WALK_NATIVE_ROOT=$nativeRoot" "WALK_SSH_HOST=$ip" bash "$linuxKit/servers.sh" $linuxKit $linuxRoot $linuxProof $prefix
  if ($LASTEXITCODE) { throw 'The server could not be prepared' }
  wsl -d Ubuntu-24.04 -u root -- curl --fail --silent http://127.0.0.1:2300/state
  if ($LASTEXITCODE) { throw 'The WSL relay did not survive its setup command' }
  $ssh = Join-Path $env:USERPROFILE '.ssh'
  New-Item -ItemType Directory -Force $ssh | Out-Null
  Copy-Item (Join-Path $root 'ssh\config') (Join-Path $ssh 'config')
  $identity = Join-Path $root 'ssh\id'
  icacls $identity /inheritance:r /grant:r "$($env:USERNAME):(R)" | Out-Null
  & C:\Windows\System32\OpenSSH\ssh.exe -o BatchMode=yes 'shelf-a' hostname
  if ($LASTEXITCODE) { throw 'The SSH connection to the fixture failed' }
  $env:WALK_FOLDER_SERVER = 'shelf-a'
  $env:WALK_ROOT = $root
  $env:WALK_PROOF = $proof
  $env:WALK_PREFIX = $prefix
  $env:WALK_RELAY_HOST = $ip
  $env:WALK_CONTROL = '["wsl.exe","-d","Ubuntu-24.04","-u","root","--exec"]'
  $env:PATH = "C:\Windows\System32\OpenSSH;$env:PATH"
  Set-DisplayResolution -Width 1920 -Height 1080 -Force -ErrorAction SilentlyContinue
  node (Join-Path $kit 'folder-walk.mjs')
  $walkExit = $LASTEXITCODE
} finally {
  wsl -d Ubuntu-24.04 -u root -- env GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted WALK_RELAY_SYSTEMD=true bash "$linuxKit/servers.sh" $linuxKit $linuxRoot $linuxProof $prefix down
  if ($keeper) { Stop-Process -Id $keeper.Id -ErrorAction SilentlyContinue }
  if ($hadSshConfig) {
    Copy-Item -LiteralPath (Join-Path $root 'ssh-config-before') -Destination $sshConfig -Force
  } elseif (Test-Path -LiteralPath $sshConfig) {
    Remove-Item -LiteralPath $sshConfig
  }
  Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue
}
if ($walkExit -ne 0) { throw "The Windows walk returned $walkExit" }
