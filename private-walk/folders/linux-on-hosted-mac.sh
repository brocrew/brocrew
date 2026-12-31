#!/usr/bin/env bash
set -euo pipefail

# Start one disposable Linux server for a built-app driver on a hosted macOS runner.
if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted ||
      ${RUNNER_OS:-} != macOS || $(uname -m) != arm64 ]]; then
  echo 'This fixture runs only on a GitHub-hosted arm64 Mac.' >&2
  exit 2
fi
if [[ $# -lt 2 || ! $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo 'Usage: linux-on-hosted-mac.sh <server Node version> <walk command> [arguments...]' >&2
  exit 2
fi
node_version=$1
shift

fixture=$(mktemp -d "${RUNNER_TEMP}/folder-linux.XXXXXX")
guest_pid=''
relay_pid=''
clean_up() {
  local result=$?
  if [[ -n "$relay_pid" ]]; then
    kill "$relay_pid" 2>/dev/null || true
    wait "$relay_pid" 2>/dev/null || true
  fi
  if [[ -n "$guest_pid" ]]; then
    kill "$guest_pid" 2>/dev/null || true
    wait "$guest_pid" 2>/dev/null || true
  fi
  if (( result != 0 )) && [[ -f "$fixture/serial.log" ]]; then
    tail -60 "$fixture/serial.log" >&2
  fi
  rm -rf -- "$fixture"
}
trap clean_up EXIT

qemu_prefix=$(brew --prefix qemu)
firmware="$qemu_prefix/share/qemu/edk2-aarch64-code.fd"
test -f "$firmware"
image=ubuntu-24.04-minimal-cloudimg-arm64.img
image_url=https://cloud-images.ubuntu.com/minimal/releases/noble/release-20261211
expected=7796da5675bf13d2a9b7308b51b655433c4d405b5740994c75bab60ecb72b200
curl -fsSL --retry 2 "$image_url/$image" -o "$fixture/$image"
actual=$(shasum -a 256 "$fixture/$image" | awk '{print $1}')
test "$actual" = "$expected"
printf 'Linux guest image SHA256 %s\n' "$actual"
qemu-img resize -f qcow2 "$fixture/$image" 16G

mkdir "$fixture/seed" "$fixture/bin"
cat > "$fixture/seed/meta-data" <<'DATA'
instance-id: brocrew-folder-walk
local-hostname: folder-walk
DATA
cat > "$fixture/seed/user-data" <<'DATA'
#cloud-config
users:
  - name: folderwalk
    shell: /bin/bash
    lock_passwd: false
ssh_pwauth: true
write_files:
  - path: /etc/ssh/sshd_config.d/00-folder-walk.conf
    permissions: '0644'
    content: |
      AllowUsers folderwalk
      PermitEmptyPasswords yes
      PasswordAuthentication yes
      KbdInteractiveAuthentication no
      PermitRootLogin no
      DisableForwarding yes
  - path: /etc/claude-code/managed-settings.json
    permissions: '0644'
    content: |
      {"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8765","ANTHROPIC_API_KEY":"fictional-folder-walk","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"}}
runcmd:
  - [install, -d, -o, folderwalk, -g, folderwalk, /home/folderwalk/shelf]
  - [passwd, -d, folderwalk]
  - [loginctl, enable-linger, folderwalk]
  - [systemctl, restart, ssh]
DATA
hdiutil makehybrid -quiet -iso -joliet -default-volume-name CIDATA \
  -o "$fixture/seed.iso" "$fixture/seed"

# No guest network access beyond the host's loopback-only SSH port.
port=22273
qemu-system-aarch64 -machine virt -cpu cortex-a72 -accel tcg,thread=multi -smp 2 -m 2048 \
  -bios "$firmware" -display none -monitor none -serial "file:$fixture/serial.log" \
  -drive "file=$fixture/$image,format=qcow2,if=virtio,discard=unmap" \
  -drive "file=$fixture/seed.iso,format=raw,if=virtio,readonly=on" \
  -netdev "user,id=walk,restrict=on,hostfwd=tcp:127.0.0.1:$port-:22" \
  -device virtio-net-pci,netdev=walk &
guest_pid=$!

relay_script=${WALK_RELAY_SCRIPT:?Provide the folder walk TCP relay.}
node "$relay_script" 2300 127.0.0.1 > "$fixture/relay.log" 2>&1 &
relay_pid=$!
for attempt in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:2300/state >/dev/null 2>&1; then break; fi
  kill -0 "$relay_pid"
  sleep 1
done
curl -fsS -d "{\"where\":\"a\",\"listen\":2301,\"port\":$port}" http://127.0.0.1:2300/add >/dev/null

cat > "$fixture/ssh-config" <<DATA
Host folder-transfer-fixture
    Port 2301
Host folder-transfer-control
    Port $port
Host folder-transfer-fixture folder-transfer-control
    HostName 127.0.0.1
    User folderwalk
    BatchMode yes
    ConnectTimeout 5
    StrictHostKeyChecking accept-new
    UserKnownHostsFile "$fixture/known-hosts"
Host *
    IdentitiesOnly yes
    IdentityAgent none
    IdentityFile none
DATA

for program in ssh sftp scp; do
  printf '#!/bin/sh\nexec /usr/bin/%s -F "%s/ssh-config" "$@"\n' "$program" "$fixture" > "$fixture/bin/$program"
  chmod 755 "$fixture/bin/$program"
done
export PATH="$fixture/bin:$PATH"
export FOLDER_WALK_SERVER=folder-transfer-fixture
export FOLDER_WALK_CONTROL=folder-transfer-control
export WALK_RELAY_HOST=127.0.0.1
export WALK_FOLDER_SERVER="$FOLDER_WALK_SERVER"
export WALK_FOLDER_CWD=/home/folderwalk/shelf
export WALK_REMOTE_NODE="/home/folderwalk/.brocrew/node/$node_version/bin/node"

ready=false
for attempt in $(seq 1 45); do
  if ssh "$FOLDER_WALK_CONTROL" 'test "$(uname -s)" = Linux && systemctl --user show-environment >/dev/null'; then
    ready=true
    break
  fi
  kill -0 "$guest_pid"
  sleep 4
done
if [[ "$ready" != true ]]; then
  echo 'The disposable Linux guest did not reach SSH and its user service.' >&2
  exit 1
fi

# Stage the portable Node runtime from the host. The guest has no public network route.
node_archive="node-$node_version-linux-arm64.tar.xz"
node_url="https://nodejs.org/dist/$node_version"
curl -fsSL --retry 2 "$node_url/SHASUMS256.txt" -o "$fixture/node-sums"
curl -fsSL --retry 2 "$node_url/$node_archive" -o "$fixture/$node_archive"
expected=$(awk -v name="$node_archive" '$2 == name {print $1}' "$fixture/node-sums")
actual=$(shasum -a 256 "$fixture/$node_archive" | awk '{print $1}')
test -n "$expected" && test "$actual" = "$expected"
ssh "$FOLDER_WALK_CONTROL" \
  "mkdir -p .brocrew/node/$node_version && tar -xJ --strip-components=1 -C .brocrew/node/$node_version && .brocrew/node/$node_version/bin/node -v" \
  < "$fixture/$node_archive"
sdk_package='@anthropic-ai/claude-agent-sdk-linux-arm64'
sdk_version="${FOLDER_WALK_SDK_VERSION:?Provide the pinned Linux Claude SDK fixture version.}"
[[ $sdk_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
npm pack --pack-destination "$fixture" "$sdk_package@$sdk_version" > "$fixture/claude-package-name"
claude_archive=$(tail -1 "$fixture/claude-package-name")
ssh "$FOLDER_WALK_CONTROL" 'set -eu
  mkdir -p .local/bin claude-package
  tar -xz -C claude-package
  found=$(find claude-package -type f -name claude -size +10M -print -quit)
  test -n "$found"
  mv "$found" .local/bin/claude
  chmod 755 .local/bin/claude
  rm -rf claude-package
  .local/bin/claude --version' < "$fixture/$claude_archive"

mock_source="$(dirname "$relay_script")/mock.mjs"
ssh "$FOLDER_WALK_CONTROL" 'cat > folder-model.mjs' < "$mock_source"
ssh "$FOLDER_WALK_CONTROL" "systemd-run --user --collect --unit folder-model \
  --setenv=WALK_SERVER=a \
  \$HOME/.brocrew/node/$node_version/bin/node \$HOME/folder-model.mjs 8765 \$HOME/folder-model.log"
ssh "$FOLDER_WALK_CONTROL" 'uname -sm && df -h /'
df -h "$fixture"

"$@"
