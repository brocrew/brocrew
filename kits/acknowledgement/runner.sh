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
  kill "$relay" 2>/dev/null || true
  for server in "${servers[@]}"; do
    docker unpause "$server" >/dev/null 2>&1 || true
    docker rm -f "$server" >/dev/null 2>&1 || true
  done
  for p in claude codex; do sudo umount "$isolated/$p/data" 2>/dev/null || true; done
  rm -rf -- "$isolated"
}
trap cleanup EXIT
ssh-keygen -q -t ed25519 -N '' -f "$isolated/ssh/id"
docker build --quiet --tag "$prefix" "$kit"
node "$kit/relay.mjs" 2300 > "$proof/relay.log" 2>&1 &
relay=$!
sleep 1; n=0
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
  # A small disk of its own, so that filling it fills nothing else.
  if [ "$location" = c ] && [[ "${WALK_PART:-}" == *luck* ]]; then docker exec "$server" bash -c 'cp -a /home/walk /tmp/home-kept && mount -t tmpfs -o size=2g,mode=755 tmpfs /home/walk && cp -a /tmp/home-kept/. /home/walk/ && chown walk:walk /home/walk'; fi
  docker exec "$server" bash /opt/walk/prepare-server.sh "$location"
  port=$(docker port "$server" 22/tcp | cut -d: -f2); n=$((n + 1)); curl -s -d "{\"where\":\"$location\",\"listen\":$((2300 + n)),\"port\":$port}" http://127.0.0.1:2300/add; port=$((2300 + n))
  printf 'Host shelf-%s shelf-%s*\n  HostName 127.0.0.1\n  Port %s\n  User walk\n  IdentityFile %s/ssh/id\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n  UserKnownHostsFile %s/ssh/known-hosts\n  ServerAliveInterval 5\n  ServerAliveCountMax 3\n' \
    "$location" "$location" "$port" "$isolated" "$isolated" >> "$isolated/ssh/config"
  ssh -F "$isolated/ssh/config" -o BatchMode=yes -o ConnectTimeout=10 "shelf-$location" hostname
  docker cp "$kit/sign-in-codex.sh" "$server:/opt/walk/sign-in-codex.sh"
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

if [[ "${WALK_PART:-}" == *luck* ]]; then
  mkdir -p "$isolated/bin"; printf '#!/bin/bash\nexec %q %q %q "$@"\n' "$(command -v node)" "$kit/ssh-garble.mjs" "$isolated/garble" > "$isolated/bin/ssh"
  chmod 755 "$isolated/bin/ssh"; export PATH="$isolated/bin:$PATH"
fi

if [[ "${WALK_PART:-}" == *mydisk* || "${WALK_PART:-}" == *gap* || "${WALK_PART:-}" == *flaps* || "${WALK_PART:-}" == *fullopen* || "${WALK_PART:-}" == *slowcall* ]]; then for p in ${WALK_PROVIDERS:-claude}; do mkdir -p "$isolated/$p/data"; sudo mount -t tmpfs -o "size=600m,uid=$(id -u),gid=$(id -g),mode=700" tmpfs "$isolated/$p/data"; mountpoint "$isolated/$p/data"; done; fi

if [ "${WALK_PART:-}" = acknowledgement ]; then
  mkdir -p "$isolated/bin"
  cat > "$isolated/bin/ssh" <<WRAP
#!/bin/bash
case "\${*: -1}" in
  *server.mjs*' bridge') exec "$(command -v node)" "$kit/drop-ack.mjs" "$proof/acknowledgement.jsonl" "\$@" ;;
  *) exec /usr/bin/ssh "\$@" ;;
esac
WRAP
  chmod 755 "$isolated/bin/ssh"
  export PATH="$isolated/bin:$PATH"
fi

status=0
for provider in ${WALK_PROVIDERS:-claude codex}; do
  xvfb-run -a -s '-screen 0 1600x1050x24' node "$kit/handover.mjs" "$provider" || status=1
done
exit "$status"
