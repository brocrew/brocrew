#!/usr/bin/env bash
set -euo pipefail
place=$1
container=$2
[[ "$container" =~ ^landed-walk-[0-9]+-[0-9]+-a$ ]]
cd "$place"
archive=node-v24.22.0-linux-x64.tar.gz
base=https://nodejs.org/download/release/v24.22.0
curl -fsSL --retry 2 "$base/$archive" -o "$archive"
curl -fsSL --retry 2 "$base/SHASUMS256.txt" -o node-sums
awk -v archive="$archive" '$2 == archive { print $1 "  " $2 }' node-sums | sha256sum --check
tar -xzf "$archive" --strip-components=2 node-v24.22.0-linux-x64/bin/node
printf 'Using one native Linux stand-in program\n'
./node --version
curl -fsSL --retry 2 'https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk-linux-x64/-/claude-agent-sdk-linux-x64-0.3.358.tgz' -o claude.tgz
tar -xzf claude.tgz
binary=$(find package -type f -name claude -size +10M -print -quit)
test -n "$binary"
docker exec "$container" install -d -o walk -g walk /home/walk/.local/bin /home/walk/.brocrew/node/v24.22.0/bin
docker cp "$binary" "$container:/home/walk/.local/bin/claude"
docker cp node "$container:/home/walk/.brocrew/node/v24.22.0/bin/node"
docker exec "$container" bash -c 'chmod 755 /home/walk/.local/bin/claude /home/walk/.brocrew/node/v24.22.0/bin/node && chown -R walk:walk /home/walk/.local /home/walk/.brocrew'
