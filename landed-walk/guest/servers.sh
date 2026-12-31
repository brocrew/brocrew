#!/usr/bin/env bash
set -euo pipefail
# These are disposable hosted-runner containers. Never use this script on a developer machine.
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 9
kit=$1; root=$2; proof=$3; prefix=$4; way=${5:-up}
mkdir -p "$root/ssh" "$proof"
if [ "$way" = down ]; then
  for place in a; do docker rm -f "$prefix-$place" >/dev/null 2>&1 || true; done
  if [ "${WALK_RELAY_SYSTEMD:-}" = true ]; then systemctl stop "$prefix-relay.service" || true; fi
  if [ -f "$root/relay.pid" ]; then kill "$(cat "$root/relay.pid")" 2>/dev/null || true; fi
  exit 0
fi
ssh-keygen -q -t ed25519 -N '' -f "$root/ssh/id"
docker build --quiet --tag "$prefix" "$kit"
if [ "${WALK_RELAY_SYSTEMD:-}" = true ]; then
  systemd-run --collect --unit "$prefix-relay" --property="StandardOutput=append:$proof/relay.log" --property="StandardError=append:$proof/relay.log" /usr/bin/node "$kit/relay.mjs" 2300
else
  nohup node "$kit/relay.mjs" 2300 "${WALK_RELAY_BIND:-0.0.0.0}" > "$proof/relay.log" 2>&1 < /dev/null &
  echo $! > "$root/relay.pid"
fi
sleep 1; n=0
for place in a; do
  server="$prefix-$place"
  docker run -d --privileged --name "$server" --hostname "shelf-$place" \
    --cgroupns=private --tmpfs /run --tmpfs /run/lock \
    --mount "type=bind,src=$root/ssh/id.pub,dst=/walk-public-key,readonly" \
    --add-host api.anthropic.com:127.0.0.1 --add-host api.openai.com:127.0.0.1 \
    --add-host auth.openai.com:127.0.0.1 --add-host chatgpt.com:127.0.0.1 \
    -p "${WALK_RELAY_BIND:-0.0.0.0}::22" "$prefix"
  for attempt in {1..50}; do
    if docker exec "$server" systemctl is-active --quiet ssh.service 2>/dev/null; then break; fi
    sleep 1
  done
  docker exec "$server" systemctl is-active --quiet ssh.service
  docker exec "$server" bash /opt/walk/prepare-server.sh "$place"
  port=$(docker port "$server" 22/tcp | head -1 | awk -F: '{print $NF}'); n=$((n+1))
  curl --fail --silent -d "{\"where\":\"$place\",\"listen\":$((2300+n)),\"port\":$port}" http://127.0.0.1:2300/add >/dev/null
  printf 'Host shelf-%s\n  HostName %s\n  Port %s\n  User walk\n  IdentityFile %s/ssh/id\n  IdentitiesOnly yes\n  IdentityAgent none\n  StrictHostKeyChecking accept-new\n  UserKnownHostsFile %s/ssh/known-hosts\n  ServerAliveInterval 5\n  ServerAliveCountMax 3\n' \
    "$place" "${WALK_SSH_HOST:-127.0.0.1}" "$((2300+n))" "${WALK_NATIVE_ROOT:-$root}" "${WALK_NATIVE_ROOT:-$root}" >> "$root/ssh/config"
done
chmod 600 "$root/ssh/id" "$root/ssh/config"
echo 'The isolated SSH server and its stand-in model are ready.'
