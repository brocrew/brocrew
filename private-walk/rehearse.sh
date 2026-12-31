#!/bin/bash
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 9
phase=$1
T="$RUNNER_TEMP"
if [ "$RUNNER_OS" = Windows ]; then T="$(cygpath -u "$T")"; fi
kit="$PWD/private-walk"
out="$T/evidence/$phase"
mkdir -p "$out"
hosts=/etc/hosts
if [ "$RUNNER_OS" = Windows ]; then hosts=/c/Windows/System32/drivers/etc/hosts; fi
backup="$T/hosts-$phase-backup"
cp "$hosts" "$backup"
service=''
managed=''
restore() {
  if [ -n "$service" ]; then
    if [ "$RUNNER_OS" = macOS ]; then sudo kill "$service" >/dev/null 2>&1 || true
    else kill "$service" >/dev/null 2>&1 || true; fi
  fi
  if [ -n "$managed" ]; then
    if [ "$RUNNER_OS" = macOS ]; then sudo rm -f "$managed"
    else rm -f "$managed"; fi
  fi
  if [ "$RUNNER_OS" = Windows ]; then
    cp "$backup" "$hosts"
    ipconfig //flushdns >/dev/null
  else
    sudo cp "$backup" "$hosts"
    sudo dscacheutil -flushcache
  fi
}
trap restore EXIT

names='api.anthropic.com claude.ai claude.com platform.claude.com console.anthropic.com statsig.anthropic.com auth.openai.com api.openai.com chatgpt.com openai.com platform.openai.com api.elevenlabs.io brocrew.app github.com api.github.com raw.githubusercontent.com'
for name in $names; do
  if [ "$RUNNER_OS" = Windows ]; then printf '127.0.0.1 %s\r\n::1 %s\r\n' "$name" "$name" >> "$hosts"
  else printf '127.0.0.1 %s\n::1 %s\n' "$name" "$name" | sudo tee -a "$hosts" >/dev/null; fi
done
if [ "$RUNNER_OS" = Windows ]; then
  ipconfig //flushdns >/dev/null
  net stop W3SVC >/dev/null 2>&1 || true
else
  sudo dscacheutil -flushcache
fi
for name in $names; do
  for scheme in https http; do
    ip=$(curl --noproxy '*' -sk -m 3 -o /dev/null -w '%{remote_ip}' "$scheme://$name/" || true)
    case "$ip" in ''|127.*|::1) ;; *) echo "Outside address reached for $name"; exit 9 ;; esac
  done
done

case "$phase" in
  day)
    if [ "$RUNNER_OS" = Windows ]; then
      folder='/c/Program Files/ClaudeCode'
      mkdir -p "$folder"
      test ! -e "$folder/managed-settings.json"
      managed="$folder/managed-settings.json"
      node scripts/lib/scripted-claude.mjs managed-settings 8765 > "$managed"
    else
      folder='/Library/Application Support/ClaudeCode'
      sudo mkdir -p "$folder"
      test ! -e "$folder/managed-settings.json"
      managed="$folder/managed-settings.json"
      node scripts/lib/scripted-claude.mjs managed-settings 8765 | sudo tee "$managed" >/dev/null
    fi
    (
      cd "$T"
      MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -days 2 \
        -subj '/CN=raw.githubusercontent.com' \
        -addext 'subjectAltName=DNS:raw.githubusercontent.com,DNS:github.com' \
        -keyout catalogue.key -out catalogue.pem > "$out/certificate.log" 2>&1
    )
    node_path=$(command -v node)
    local_paths="$T"
    if [ "$RUNNER_OS" = Windows ]; then local_paths=$(cygpath -w "$T"); fi
    export NODE_EXTRA_CA_CERTS="$local_paths/catalogue.pem" PLUGIN_FOLDER="$local_paths/walk-plugins" VOICE_SAMPLE="$local_paths/voice.mp3"
    if [ "$RUNNER_OS" = macOS ]; then
      sudo env "GITHUB_ACTIONS=$GITHUB_ACTIONS" "RUNNER_ENVIRONMENT=$RUNNER_ENVIRONMENT" "$node_path" \
        "$kit/catalogue.mjs" "$T/speech-package" "$T/catalogue.key" "$T/catalogue.pem" > "$out/catalogue.log" 2>&1 &
    else
      "$node_path" "$kit/catalogue.mjs" "$T/speech-package" "$T/catalogue.key" "$T/catalogue.pem" > "$out/catalogue.log" 2>&1 &
    fi
    service=$!
    for attempt in 1 2 3 4 5; do
      grep -q '^catalogue ready' "$out/catalogue.log" && break
      sleep 1
    done
    grep -q '^catalogue ready' "$out/catalogue.log"
    node "$kit/deadline.mjs" 950 "$kit/day.mjs" "$out" "$APP_EXE" "$BASE_EXE" 2>&1 | tee "$out/walk.log"
    ;;
  sign-in)
    export TOOLS="$kit" OUT="$out"
    if [ "$RUNNER_OS" = macOS ]; then
      bash "$kit/auth/mac/walk.sh" "${APP_EXE%/Contents/MacOS/BroCrew}" after
    else
      export TOOLS="$(cygpath -w "$kit")" OUT="$(cygpath -w "$out")"
      work=$(cygpath -w "$T/auth-walk")
      node "$kit/auth/windows/setup.mjs" "$work"
      node "$kit/auth/standin.mjs" "$work/standin" 19691 > "$out/service-error.txt" 2>&1 &
      service=$!
      sleep 2
      rc=0
      node "$kit/auth/windows/drive.mjs" "$APP_EXE" "$work" after || rc=$?
      cp "$T/auth-walk/standin/"*.log "$out/"
      exit "$rc"
    fi
    ;;
  *) exit 2 ;;
esac
