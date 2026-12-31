#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
hosts=/etc/hosts
if [[ "$RUNNER_OS" == Windows ]]; then
  hosts=/c/Windows/System32/drivers/etc/hosts
  cp "$hosts" "$RUNNER_TEMP/landed-original-hosts"
  use=()
else
  sudo cp "$hosts" "$RUNNER_TEMP/landed-original-hosts"
  use=(sudo)
fi
restore() {
  "${use[@]}" cp "$RUNNER_TEMP/landed-original-hosts" "$hosts"
  if [[ "$RUNNER_OS" == Windows ]]; then ipconfig //flushdns > /dev/null; else sudo dscacheutil -flushcache; fi
}
trap restore EXIT
sites='brocrew.app github.com api.github.com raw.githubusercontent.com auth.openai.com api.openai.com chatgpt.com openai.com platform.openai.com api.anthropic.com claude.ai claude.com platform.claude.com console.anthropic.com api.elevenlabs.io'
for host in $sites; do printf '127.0.0.1 %s\n::1 %s\n' "$host" "$host"; done | "${use[@]}" tee -a "$hosts" > /dev/null
if [[ "$RUNNER_OS" == Windows ]]; then ipconfig //flushdns >/dev/null; else sudo dscacheutil -flushcache; fi
for host in $sites; do
  remote="$(curl --noproxy '*' -sk -m 3 -o /dev/null -w '%{remote_ip}' "https://$host/" || true)"
  case "$remote" in ''|127.*|::1) ;; *) echo "Outside provider address reached for $host"; exit 9 ;; esac
done
node "$GITHUB_WORKSPACE/landed-walk/walk.mjs" 2>&1 | tee "$WALK_EVIDENCE/walk.log"
