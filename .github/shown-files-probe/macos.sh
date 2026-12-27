#!/bin/bash
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" = github-hosted && "${GITHUB_ACTIONS:-}" = true ]]
root="$(mktemp -d "${RUNNER_TEMP}/shown-share.XXXXXX")"
root="$(realpath "$root")"
mkdir "$root/export" "$root/mount"
chmod 755 "$root" "$root/export"
printf '# Mounted fixture\n' > "$root/export/control.md"
printf '# Uncached mounted fixture\n' > "$root/export/uncached.md"
for i in 1 2 3; do
  printf '# Uncached mounted fixture\n' > "$root/export/uncached-$i.md"
done
proxy=
mounted=
started=
[[ ! -e /etc/exports ]]
if [[ -e /etc/nfs.conf ]]; then sudo cp -p /etc/nfs.conf "$root/original-nfs.conf"; fi
cleanup() {
  if [[ -e "$root/paused" ]]; then rm "$root/paused"; fi
  if [[ -n "$mounted" ]]; then sudo umount -f "$root/mount" || true; fi
  if [[ -n "$proxy" ]]; then kill "$proxy" 2>/dev/null || true; fi
  if [[ -n "$started" ]]; then sudo nfsd stop || true; fi
  sudo rm -f /etc/exports
  if [[ -e "$root/original-nfs.conf" ]]; then
    sudo cp -p "$root/original-nfs.conf" /etc/nfs.conf
  else
    sudo rm -f /etc/nfs.conf
  fi
}
trap cleanup EXIT
printf '%s -ro 127.0.0.1\n' "$root/export" | sudo tee /etc/exports
printf 'nfs.server.port = 35450\nnfs.server.mount.port = 35451\nnfs.server.mount.require_resv_port = 0\nnfs.server.require_resv_port = 0\n' | sudo tee /etc/nfs.conf
sudo nfsd checkexports
sudo nfsd start
started=yes
node .github/shown-files-probe/proxy.mjs 35450 "$root/paused" "$root/held" "$root/ready" &
proxy=$!
for unused in 1 2 3 4 5; do
  if [[ -f "$root/ready" ]] && nc -z 127.0.0.1 35451; then break; fi
  sleep 1
done
sudo mount_nfs -o vers=3,tcp,port=35449,mountport=35451,soft,timeo=20,retrans=5,retrycnt=1,noac,locallocks "127.0.0.1:$root/export" "$root/mount"
mounted=yes
test "$(cat "$root/mount/control.md")" = '# Mounted fixture'
mount | grep -F "$root/mount"
SHOWN_PROBE=share SHOWN_REMOTE="$root/mount" SHOWN_PAUSE="$root/paused" SHOWN_HELD="$root/held" pnpm exec vitest run --project desktop apps/desktop/test/shown-files-hosted.probe.test.ts
