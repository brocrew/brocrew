#!/bin/bash
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 1
ROOT="$RUNNER_TEMP/ask-stop"
OUT="$GITHUB_WORKSPACE/out"
KIT="$GITHUB_WORKSPACE/known-mac"
TOOLS="$ROOT/tools"
TLS="$ROOT/tls"
mount="$(mktemp -d "$RUNNER_TEMP/known-mac.XXXXXXXX")"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$GITHUB_WORKSPACE"/candidate/*.dmg >/dev/null
APP="$RUNNER_TEMP/known-app/BroCrew.app"
mkdir -p "$(dirname "$APP")"
ditto "$mount/BroCrew.app" "$APP"
hdiutil detach "$mount" >/dev/null
[ -n "$APP" ]
mkdir -p "$TLS" "$OUT" "$ROOT/home"
npm install --prefix "$TOOLS" --no-audit --no-fund 'playwright-core@1.49.1' '@anthropic-ai/claude-code@2.1.290'
HOME="$ROOT/home" "$TOOLS/node_modules/.bin/claude" --version >> "$OUT/source.txt"
printf 'subjectAltName=DNS:api.anthropic.com,DNS:platform.claude.com,DNS:console.anthropic.com,DNS:api.openai.com,DNS:chatgpt.com,DNS:auth.openai.com\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$TLS/ext.cnf"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TLS/ca.key" -out "$TLS/ca.pem" -days 2 -subj '/CN=Synthetic walk CA' 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout "$TLS/leaf.key" -out "$TLS/leaf.csr" -subj '/CN=api.anthropic.com' 2>/dev/null
openssl x509 -req -in "$TLS/leaf.csr" -CA "$TLS/ca.pem" -CAkey "$TLS/ca.key" -CAcreateserial -days 2 -extfile "$TLS/ext.cnf" -out "$TLS/leaf.pem" 2>/dev/null
provider_hosts=(api.anthropic.com platform.claude.com console.anthropic.com claude.ai
                www.claude.ai claude.com www.claude.com auth.anthropic.com
                auth.claude.ai account.anthropic.com statsig.anthropic.com
                api.openai.com chatgpt.com auth.openai.com)
for hostname in "${provider_hosts[@]}"; do
  printf '127.0.0.1 %s\n' "$hostname" | sudo tee -a /etc/hosts >/dev/null
done
sudo dscacheutil -flushcache
node --input-type=module -e '
  import { lookup } from "node:dns/promises";
  for (const host of process.argv.slice(1)) {
    const addresses = await lookup(host, { all: true });
    if (!addresses.length || addresses.some(({ address }) => address !== "127.0.0.1")) {
      throw new Error("Provider route is not loopback: " + host);
    }
    console.log(host + " is loopback");
  }
' "${provider_hosts[@]}" >> "$OUT/loopback.txt"
node "$KIT/mock.mjs" 19692 "$OUT/model.log" &
MODEL_PID=$!
sudo env DIRECT_PORT=443 "$(command -v node)" "$KIT/proxy.mjs" "$TLS" 19691 >"$OUT/proxy.log" 2>&1 &
PROXY_LAUNCH_PID=$!
trap 'kill "$MODEL_PID" 2>/dev/null || true; sudo kill "$PROXY_LAUNCH_PID" 2>/dev/null || true' EXIT
for n in $(seq 1 20); do
  if curl --silent --fail --max-time 2 --noproxy '*' --cacert "$TLS/ca.pem" https://api.anthropic.com/v1/models >/dev/null &&
     curl --silent --fail --max-time 2 --noproxy '' --proxy http://127.0.0.1:19691 --cacert "$TLS/ca.pem" https://api.openai.com/v1/models >/dev/null; then
    break
  fi
  [ "$n" != 20 ] || { cat "$OUT/proxy.log"; exit 1; }
  sleep 1
done
node "$KIT/drive.mjs" "$APP" "$ROOT" "$OUT" "$TOOLS"
