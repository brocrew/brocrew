$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This fixture requires a disposable hosted Windows runner.'
}
$PSNativeCommandUseErrorActionPreference = $false
$base = Join-Path $env:RUNNER_TEMP 'fictional-linux'
$seed = Join-Path $base 'seed'
$out = Join-Path (Get-Location) 'out'
$null = New-Item -ItemType Directory -Force $seed, $out

$qemu = Get-Command qemu-system-x86_64.exe -ErrorAction SilentlyContinue
if (-not $qemu) {
    choco install qemu --yes --no-progress | Out-File (Join-Path $out 'qemu-install.txt')
    if ($LASTEXITCODE -ne 0) { throw "QEMU installation exited $LASTEXITCODE." }
}
$qemuPath = if ($qemu) { $qemu.Source } else { Join-Path $env:ProgramFiles 'qemu/qemu-system-x86_64.exe' }
$qemuImg = Join-Path (Split-Path $qemuPath) 'qemu-img.exe'
$ssh = Join-Path $env:WINDIR 'System32/OpenSSH/ssh.exe'
$keygen = Join-Path $env:WINDIR 'System32/OpenSSH/ssh-keygen.exe'
$scp = Join-Path $env:WINDIR 'System32/OpenSSH/scp.exe'
$disk = Join-Path $base 'ubuntu.img'
$overlay = Join-Path $base 'walk.qcow2'
$seedIso = Join-Path $base 'seed.iso'
$key = Join-Path $base 'walk-ssh'
$known = Join-Path $base 'known_hosts'
$serial = Join-Path $base 'serial.log'
curl.exe --fail --location --retry 2 --silent --show-error -o $disk 'https://cloud-images.ubuntu.com/minimal/releases/noble/release/ubuntu-24.04-minimal-cloudimg-amd64.img'
if ($LASTEXITCODE -ne 0) { throw 'The Ubuntu guest image did not download.' }
& $qemuImg create -f qcow2 -F qcow2 -b $disk $overlay 9G
if ($LASTEXITCODE -ne 0) { throw 'The Ubuntu guest overlay was not created.' }

$madeKey = Start-Process -FilePath $keygen -ArgumentList ('-q -t ed25519 -N "" -f "{0}"' -f $key) -NoNewWindow -PassThru -Wait
if ($madeKey.ExitCode -ne 0) { throw 'The fixture SSH key could not be generated.' }
$publicKey = (Get-Content "$key.pub" -Raw).Trim()
@'
instance-id: brocrew-fictional-windows-lane
local-hostname: garden-server
'@ | Set-Content -Encoding ascii (Join-Path $seed 'meta-data')
@"
#cloud-config
users:
  - name: walk
    gecos: Fictional Walk
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - "$publicKey"
ssh_pwauth: false
write_files:
  - path: /etc/claude-code/managed-settings.json
    permissions: '0644'
    content: |
      {"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8765","ANTHROPIC_API_KEY":"sk-ant-made-up-good-remote","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"}}
packages: [ca-certificates, curl, tar, nodejs, openssh-server]
runcmd:
  - systemctl enable --now ssh
  - loginctl enable-linger walk
  - sh -c 'ip -br addr; ss -lntp; systemctl status ssh ssh.socket --no-pager || true'
  - sh -c 'printf "127.0.0.1 api.anthropic.com platform.claude.com\n" >> /etc/hosts'
"@ | Set-Content -Encoding ascii (Join-Path $seed 'user-data')

# Supply a read-only NoCloud seed through Windows' disc-image API.
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class SeedImage {
    public static void Save(object source, string path) {
        var stream = (IStream)source;
        var count = Marshal.AllocHGlobal(sizeof(int));
        try {
            var bytes = new byte[65536];
            using (var output = File.Create(path)) {
                while (true) {
                    stream.Read(bytes, bytes.Length, count);
                    var read = Marshal.ReadInt32(count);
                    if (read == 0) break;
                    output.Write(bytes, 0, read);
                }
            }
        } finally {
            Marshal.FreeHGlobal(count);
        }
    }
}
'@
$image = New-Object -ComObject IMAPI2FS.MsftFileSystemImage
$image.FileSystemsToCreate = 3
$image.VolumeName = 'CIDATA'
$image.Root.AddTree($seed, $false)
$result = $image.CreateResultImage()
[SeedImage]::Save($result.ImageStream, $seedIso)

$start = @{
    FilePath = $qemuPath
    ArgumentList = @(
        '-accel', 'tcg,thread=multi', '-cpu', 'max', '-smp', '2', '-m', '2048', '-display', 'none',
        '-serial', ('"file:{0}"' -f $serial), '-drive', ('"file={0},if=virtio,format=qcow2"' -f $overlay),
        '-cdrom', ('"{0}"' -f $seedIso), '-boot', 'c',
        '-netdev', 'user,id=walknet,hostfwd=tcp:127.0.0.1:2222-:22', '-device', 'virtio-net-pci,netdev=walknet'
    )
    PassThru = $true
    WindowStyle = 'Hidden'
    RedirectStandardOutput = Join-Path $out 'qemu-stdout.txt'
    RedirectStandardError = Join-Path $out 'qemu-stderr.txt'
}
$vm = Start-Process @start
$vm.Id | Set-Content -Encoding ascii (Join-Path $base 'qemu.pid')

$hostKey = $null
for ($i = 0; $i -lt 90; $i++) {
    $vm.Refresh()
    if ($vm.HasExited) { throw "The Linux guest exited with code $($vm.ExitCode)." }
    if (Test-Path $serial) {
        $hostKey = Select-String -Path $serial -Pattern '^ssh-ed25519 ([A-Za-z0-9+/=]+) root@garden-server' | Select-Object -Last 1
        if ($hostKey) { break }
    }
    Start-Sleep -Seconds 3
}
if (-not $hostKey) { throw 'Cloud-init did not publish the guest SSH public key on its serial console.' }
"[127.0.0.1]:2222 ssh-ed25519 $($hostKey.Matches[0].Groups[1].Value)" | Set-Content -Encoding ascii $known
Get-NetTCPConnection -LocalPort 2222 -ErrorAction SilentlyContinue |
    Select-Object LocalAddress, LocalPort, State, OwningProcess | Out-File (Join-Path $out 'windows-guest-listener.txt')
$keyPath = $key.Replace('\', '/')
$knownPath = $known.Replace('\', '/')
$config = @"
Host garden-server
    HostName 127.0.0.1
    Port 2222
    User walk
    IdentityFile "$keyPath"
    UserKnownHostsFile "$knownPath"
    StrictHostKeyChecking yes
    IdentitiesOnly yes
    BatchMode yes
"@
foreach ($account in @($env:USERPROFILE, (Join-Path $env:RUNNER_TEMP 'fictional-walk-home'))) {
    $dotSsh = Join-Path $account '.ssh'
    $null = New-Item -ItemType Directory -Force $dotSsh
    $config | Add-Content -Encoding ascii (Join-Path $dotSsh 'config')
}
$connected = $false
for ($i = 0; $i -lt 15; $i++) {
    & $ssh -vv -o ConnectTimeout=5 garden-server true 2>&1 | Out-File (Join-Path $out 'windows-guest-ssh.txt')
    if ($LASTEXITCODE -eq 0) {
        $connected = $true
        break
    }
    Start-Sleep -Seconds 4
}
if (-not $connected) { throw 'Native Windows SSH could not reach the console-verified guest. See the listener and SSH logs.' }
& $ssh garden-server 'cloud-init status --wait && node --version && uname -sm' | Out-File (Join-Path $out 'linux-start.txt')
if ($LASTEXITCODE -ne 0) { throw 'The Linux guest provisioning did not complete.' }
$packName = & npm.cmd pack '@anthropic-ai/claude-agent-sdk-linux-x64@0.3.358' --pack-destination $base --silent
if ($LASTEXITCODE -ne 0 -or -not $packName) { throw 'The pinned Linux provider package did not download.' }
$packPath = Join-Path $base ($packName | Select-Object -Last 1)
& $scp $packPath 'garden-server:/home/walk/claude-linux.tgz'
if ($LASTEXITCODE -ne 0) { throw 'The pinned Linux provider package did not copy to the guest.' }
$installProvider = @'
set -eu
stage=$(mktemp -d)
trap 'exit' HUP TERM
tar -xzf "$HOME/claude-linux.tgz" -C "$stage"
provider=$(find "$stage" -type f -name claude -print -quit)
test -n "$provider"
sudo install -m 755 "$provider" /usr/local/bin/claude
awk '/^flags[[:space:]]*:/{print; exit}' /proc/cpuinfo
'@
$installProvider | & $ssh garden-server 'tr -d "\r" | bash -s' |
    Out-File (Join-Path $out 'guest-claude-cpu.txt')
if ($LASTEXITCODE -ne 0) { throw 'The pinned provider did not install in the disposable Linux guest.' }
& $ssh garden-server '/usr/local/bin/claude --version' | Out-File (Join-Path $out 'guest-claude-version.txt')
if ($LASTEXITCODE -ne 0) { throw 'The pinned provider did not start in the disposable Linux guest.' }
& $scp (Join-Path $PSScriptRoot 'server-model.mjs') 'garden-server:/home/walk/standin.mjs'
if ($LASTEXITCODE -ne 0) { throw 'Unable to copy the fictional server model.' }
& $ssh garden-server 'XDG_RUNTIME_DIR=/run/user/$(id -u) systemd-run --user --unit=walk-model /usr/bin/node /home/walk/standin.mjs 8765 /home/walk/model.log'
if ($LASTEXITCODE -ne 0) { throw 'Unable to start the fictional server model.' }
$modelReady = $false
for ($i = 0; $i -lt 10; $i++) {
    & $ssh garden-server 'curl -s -o /dev/null http://127.0.0.1:8765/v1/models'
    if ($LASTEXITCODE -eq 0) {
        'Fictional Linux server and stand-in ready' | Set-Content -Encoding ascii (Join-Path $out 'linux-ready.txt')
        $modelReady = $true
        break
    }
    Start-Sleep -Seconds 2
}
if (-not $modelReady) { throw 'The fictional server model never answered.' }

# Keep the guest in the same runner step as the desktop. Record whether that
# guest process and its loopback listener are still present during the walk.
$bash = Join-Path $env:ProgramFiles 'Git/bin/bash.exe'
$driver = Start-Process -FilePath $bash -ArgumentList 'walk-kit/run-windows-fixture.sh' -PassThru -NoNewWindow
$monitor = Join-Path $out 'windows-guest-lifetime.txt'
try {
    do {
        $vm.Refresh()
        $driver.Refresh()
        $listener = Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort 2222 -ErrorAction SilentlyContinue
        $stamp = [DateTime]::UtcNow.ToString('o')
        "$stamp GuestPID=$($vm.Id) Exited=$($vm.HasExited) ListenerPID=$($listener.OwningProcess)" | Add-Content $monitor
        if ($vm.HasExited) { throw "The Linux guest exited during the desktop walk with code $($vm.ExitCode)." }
        if (-not $driver.HasExited) { Start-Sleep -Seconds 12 }
    } until ($driver.HasExited)
    $driverExit = $driver.ExitCode
} finally {
    if (-not $driver.HasExited) { Stop-Process -Id $driver.Id -ErrorAction SilentlyContinue }
    if (-not $vm.HasExited) { Stop-Process -Id $vm.Id -ErrorAction SilentlyContinue }
}
exit $driverExit
