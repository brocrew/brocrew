#!/usr/bin/env bash
set -euo pipefail
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = github-hosted && test "$RUNNER_OS" = macOS
mkdir -p out
guest="$RUNNER_TEMP/fictional-linux"
mkdir -p "$guest/seed" "$HOME/.ssh"
chmod 700 "$HOME/.ssh"
export HOMEBREW_NO_AUTO_UPDATE=1
command -v qemu-system-aarch64 >/dev/null || brew install qemu > out/qemu-install.log 2>&1
curl -fL --retry 2 -o "$guest/ubuntu.img" \
  https://cloud-images.ubuntu.com/minimal/releases/noble/release/ubuntu-24.04-minimal-cloudimg-arm64.img \
  > out/linux-image.log 2>&1
qemu-img create -f qcow2 -F qcow2 -b "$guest/ubuntu.img" "$guest/walk.qcow2" 9G
ssh-keygen -q -t ed25519 -N '' -f "$guest/walk-ssh"
cat > "$guest/seed/meta-data" <<'CLOUD'
instance-id: brocrew-fictional-lane
local-hostname: garden-server
CLOUD
public_key="$(cat "$guest/walk-ssh.pub")"
cat > "$guest/seed/user-data" <<CLOUD
#cloud-config
users:
  - name: walk
    gecos: Fictional Walk
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - "$public_key"
ssh_pwauth: false
write_files:
  - path: /etc/claude-code/managed-settings.json
    permissions: '0644'
    content: |
      {"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8765","ANTHROPIC_API_KEY":"sk-ant-made-up-good-remote","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"}}
packages:
  - ca-certificates
  - curl
  - tar
  - nodejs
runcmd:
  - systemctl enable --now ssh
  - loginctl enable-linger walk
  - sh -c 'printf "127.0.0.1 api.anthropic.com platform.claude.com\n" >> /etc/hosts'
CLOUD
hdiutil makehybrid -o "$guest/seed.iso" "$guest/seed" -iso -joliet -default-volume-name cidata > out/seed-image.log 2>&1
firmware="$(brew --prefix qemu)/share/qemu/edk2-aarch64-code.fd"
test -s "$firmware"
qemu-system-aarch64 -machine virt -cpu cortex-a72 -accel tcg,thread=multi -smp 2 -m 3072 \
  -bios "$firmware" -display none -serial "file:$guest/serial.log" \
  -drive "if=virtio,file=$guest/walk.qcow2,format=qcow2" \
  -drive "if=virtio,file=$guest/seed.iso,format=raw,readonly=on" \
  -netdev user,id=walknet,hostfwd=tcp:127.0.0.1:2222-:22 -device virtio-net-pci,netdev=walknet \
  -daemonize -pidfile "$guest/qemu.pid" > out/qemu.log 2>&1
for attempt in {1..80}; do
  if ssh-keyscan -T 3 -p 2222 127.0.0.1 > "$guest/known_hosts" 2>/dev/null && test -s "$guest/known_hosts"; then break; fi
  sleep 3
done
test -s "$guest/known_hosts"
cat > "$guest/ssh-config" <<SSH
Host garden-server
    HostName 127.0.0.1
    Port 2222
    User walk
    IdentityFile "$guest/walk-ssh"
    IdentitiesOnly yes
    StrictHostKeyChecking yes
    UserKnownHostsFile "$guest/known_hosts"
    BatchMode yes
SSH
cat "$guest/ssh-config" >> "$HOME/.ssh/config"
isolated_ssh="$RUNNER_TEMP/fictional-walk-home/.ssh"
mkdir -p "$isolated_ssh"
chmod 700 "$isolated_ssh"
cp "$guest/ssh-config" "$isolated_ssh/config"
chmod 600 "$isolated_ssh/config"
for attempt in {1..30}; do
  if ssh -o ConnectTimeout=3 garden-server 'true' 2>/dev/null; then break; fi
  sleep 3
done
ssh garden-server 'cloud-init status --wait; node --version; uname -sm' > out/linux-start.txt
scp "$(dirname "$0")/server-model.mjs" garden-server:/home/walk/standin.mjs
ssh garden-server 'systemctl --user set-environment ANTHROPIC_BASE_URL=http://127.0.0.1:8765 ANTHROPIC_API_KEY=sk-ant-made-up-good-remote CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1'
ssh garden-server 'XDG_RUNTIME_DIR=/run/user/$(id -u) systemd-run --user --unit=walk-model /usr/bin/node /home/walk/standin.mjs 8765 /home/walk/model.log'
for attempt in {1..15}; do
  if ssh garden-server 'curl -s -o /dev/null http://127.0.0.1:8765/v1/models'; then
    printf 'Fictional Linux server and stand-in ready\n' > out/linux-ready.txt
    exit 0
  fi
  sleep 2
done
exit 1
