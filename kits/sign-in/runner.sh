#!/usr/bin/env bash
set -euo pipefail

kit="$GITHUB_WORKSPACE/apps/desktop/measure/multi-server-walk"
isolated=$(mktemp -d "$RUNNER_TEMP/multi-server.XXXXXXXX")
proof="$RUNNER_TEMP/multi-server-evidence"
prefix="walk-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
export WALK_PREFIX="$prefix" WALK_ROOT="$isolated" WALK_PROOF="$proof"
mkdir -p "$proof" "$isolated/ssh"
servers=()
cleanup() {
  for server in "${servers[@]}"; do
    docker unpause "$server" >/dev/null 2>&1 || true
    docker rm -f "$server" >/dev/null 2>&1 || true
  done
  rm -rf -- "$isolated"
}
trap cleanup EXIT
ssh-keygen -q -t ed25519 -N '' -f "$isolated/ssh/id"
docker build --quiet --tag "$prefix" "$kit"
for location in a b c; do
  server="$prefix-$location"
  small=(); [ "$location" = b ] && [ "${WALK_MODE:-}" = ten ] && small=(--cpus 2 --memory 4g --memory-swap 4g)
  docker run -d --privileged "${small[@]}" --name "$server" --hostname "shelf-$location" \
    --cgroupns=private --tmpfs /run --tmpfs /run/lock \
    --mount "type=bind,src=$isolated/ssh/id.pub,dst=/walk-public-key,readonly" \
    --add-host api.anthropic.com:127.0.0.1 --add-host api.openai.com:127.0.0.1 \
    --add-host chatgpt.com:127.0.0.1 -p 127.0.0.1::22 "$prefix"
  servers+=("$server")
  for attempt in {1..40}; do
    if docker exec "$server" systemctl is-active --quiet ssh.service 2>/dev/null; then break; fi
    sleep 1
  done
  docker exec "$server" systemctl is-active --quiet ssh.service || { docker ps -a; docker logs --tail 30 "$server"; exit 1; }
  docker exec "$server" bash /opt/walk/prepare-server.sh "$location"
  port=$(docker port "$server" 22/tcp | cut -d: -f2)
  printf 'Host shelf-%s shelf-%s*\n  HostName 127.0.0.1\n  Port %s\n  User walk\n  IdentityFile %s/ssh/id\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n  UserKnownHostsFile %s/ssh/known-hosts\n  ServerAliveInterval 5\n  ServerAliveCountMax 3\n' \
    "$location" "$location" "$port" "$isolated" "$isolated" >> "$isolated/ssh/config"
  ssh -F "$isolated/ssh/config" -o BatchMode=yes -o ConnectTimeout=10 "shelf-$location" hostname
  docker cp "$kit/sign-in-codex.sh" "$server:/opt/walk/sign-in-codex.sh"
  if [ -n "${WALK_CLAUDE_PROGRAM:-}" ]; then
    docker cp "$WALK_CLAUDE_PROGRAM" "$server:/tmp/walk-claude-program"
    docker exec "$server" install -D -m 755 -o walk -g walk /tmp/walk-claude-program /home/walk/.local/bin/claude
    docker exec "$server" rm /tmp/walk-claude-program
  fi
  if [ "${WALK_SIGN_IN:-}" = account ]; then
    docker cp "$kit/sign-in-made-up.sh" "$server:/opt/walk/sign-in-made-up.sh"
for f in tls.mjs account-server.sh; do docker cp "$kit/$f" "$server:/opt/walk/$f"; done; docker exec "$server" bash /opt/walk/account-server.sh
  fi
done

# ssh reads the account's own settings, whatever HOME says; this machine is thrown away afterwards
mkdir -p ~/.ssh; chmod 700 ~/.ssh; cp "$isolated/ssh/config" ~/.ssh/config; chmod 600 ~/.ssh/config
if [ "${WALK_MODE:-}" = many ] || [ "${WALK_MODE:-}" = update ] || [ "${WALK_MODE:-}" = three ]; then
  mkdir -p "$isolated/bin" "$isolated/said"
  export SSH_LOG="$isolated/ssh-calls.tsv" SSH_SAID="$isolated/said"
  cat > "$isolated/bin/ssh" <<WRAP
#!/bin/bash
host=""; for one in "\$@"; do [ "\$host" = next ] && { host="\$one"; break; }; [ "\$one" = -- ] && host=next; done
printf '%s\tbegan\t%s\t%s\t%s\n' "\$(date +%s%3N)" "\$\$" "\$host" "\$(printf %s "\${*: -1}" | tr '\n\t' '  ')" >> "$SSH_LOG"
( tail --pid=\$\$ -f /dev/null; printf '%s\tended\t%s\n' "\$(date +%s%3N)" "\$\$" >> "$SSH_LOG" ) < /dev/null > /dev/null 2>&1 &
exec /usr/bin/ssh "\$@" < <(tee "$SSH_SAID/\$\$")
WRAP
  chmod 755 "$isolated/bin/ssh"; export PATH="$isolated/bin:$PATH"
fi

status=0
for provider in ${WALK_PROVIDERS:-claude codex}; do
  xvfb-run -a -s '-screen 0 1600x1050x24' node "$kit/walk.mjs" "$provider" || status=1
done
exit "$status"
