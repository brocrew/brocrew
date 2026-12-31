#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux ]]
walk="$GITHUB_WORKSPACE/landed-walk"
server="$RUNNER_TEMP/landed-guest"
export WALK_ROOT="$RUNNER_TEMP/landed-root"
export WALK_DISK="$RUNNER_TEMP/landed-volume"
export WALK_EVIDENCE="$RUNNER_TEMP/evidence"
export WALK_FOLDER_SERVER=shelf-a
export WALK_FOLDER_CWD=/home/walk/shelf
export WALK_SOAK_MINUTES=120
name="landed-walk-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
mkdir -p "$server" "$WALK_ROOT" "$WALK_DISK" "$WALK_EVIDENCE" "$WALK_ROOT/home/.ssh" "$WALK_ROOT/bin"
sudo -n true
export WALK_RELAY_BIND=127.0.0.1
runner_ssh="$HOME/.ssh/config"
ssh_config_installed=false

cleanup() {
  if docker container inspect "$name-a" >/dev/null 2>&1; then
    docker exec "$name-a" cat /var/log/walk-model.log > "$WALK_EVIDENCE/server-model.log" 2>/dev/null || true
  fi
  if [[ -e "$RUNNER_TEMP/landed-original-hosts" ]]; then
    sudo cp "$RUNNER_TEMP/landed-original-hosts" /etc/hosts
  fi
  if [[ "$ssh_config_installed" == true ]]; then
    if [[ -f "$server/runner-ssh-before" ]]; then
      mv "$server/runner-ssh-before" "$runner_ssh"
    else
      rm -f "$runner_ssh"
    fi
  fi
  bash "$walk/guest/servers.sh" "$walk/guest" "$server" "$WALK_EVIDENCE" "$name" down || true
  if mountpoint -q "$WALK_DISK"; then sudo umount "$WALK_DISK" || true; fi
}
trap cleanup EXIT

# A small filesystem mounted under the runner's temporary directory. Evidence is outside it.
truncate -s 768M "$RUNNER_TEMP/landed-volume.img"
mkfs.ext4 -q -F -m 0 "$RUNNER_TEMP/landed-volume.img"
sudo mount -o loop,nodev,nosuid "$RUNNER_TEMP/landed-volume.img" "$WALK_DISK"
sudo chown "$(id -u):$(id -g)" "$WALK_DISK"
printf '%s\n' "$GITHUB_RUN_ID" > "$WALK_DISK/disposable-volume.txt"

bash "$walk/guest/servers.sh" "$walk/guest" "$server" "$WALK_EVIDENCE" "$name"
install -m 600 "$server/ssh/config" "$WALK_ROOT/home/.ssh/config"
mkdir -p "$HOME/.ssh"
if [[ -e "$runner_ssh" ]]; then cp -p "$runner_ssh" "$server/runner-ssh-before"; fi
install -m 600 "$server/ssh/config" "$runner_ssh"
ssh_config_installed=true
# OpenSSH can consult the login home regardless of HOME. Set the fixture config explicitly.
for program in ssh sftp scp; do
  printf '#!/bin/sh\nexec /usr/bin/%s -F "%s" "$@"\n' "$program" "$server/ssh/config" > "$WALK_ROOT/bin/$program"
  chmod 755 "$WALK_ROOT/bin/$program"
done
export PATH="$WALK_ROOT/bin:$PATH"
ssh -o BatchMode=yes shelf-a 'hostname && systemctl --user show-environment >/dev/null'
docker exec "$name-a" install -d -o walk -g walk /home/walk/.local/bin /home/walk/.brocrew/node/v24.22.0/bin
docker cp "$CLAUDE_EXE" "$name-a:/home/walk/.local/bin/claude"
docker cp "$APP_DIR/resources/plugin-node/node" "$name-a:/home/walk/.brocrew/node/v24.22.0/bin/node"
docker exec "$name-a" bash -c 'chmod 755 /home/walk/.local/bin/claude /home/walk/.brocrew/node/v24.22.0/bin/node && chown -R walk:walk /home/walk/.local /home/walk/.brocrew'
ssh -o BatchMode=yes shelf-a '.local/bin/claude --version && .brocrew/node/v24.22.0/bin/node --version'

# Only the hosted runner. The upload step happens after this file is restored.
sudo cp /etc/hosts "$RUNNER_TEMP/landed-original-hosts"
outside='brocrew.app github.com api.github.com raw.githubusercontent.com auth.openai.com api.openai.com chatgpt.com openai.com platform.openai.com api.anthropic.com claude.ai claude.com platform.claude.com console.anthropic.com api.elevenlabs.io'
for host in $outside; do printf '127.0.0.1 %s\n::1 %s\n' "$host" "$host"; done | sudo tee -a /etc/hosts > /dev/null
for host in $outside; do
  address="$(curl --noproxy '*' -sk -m 3 -o /dev/null -w '%{remote_ip}' "https://$host/" || true)"
  case "$address" in ''|127.*|::1) ;; *) echo "Outside provider address reached for $host"; exit 9 ;; esac
done
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 > /dev/null || true
xvfb-run -a -s '-screen 0 1440x920x24' node "$walk/walk.mjs" 2>&1 | tee "$WALK_EVIDENCE/walk.log"
