#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == macOS ]]
kit="$GITHUB_WORKSPACE/landed-walk"
export WALK_ROOT="$RUNNER_TEMP/landed-root"
export WALK_DISK="$RUNNER_TEMP/landed-volume"
export WALK_EVIDENCE="$RUNNER_TEMP/evidence"
export WALK_RELAY_SCRIPT="$kit/guest/relay.mjs"
export FOLDER_WALK_SDK_VERSION=0.3.358
mkdir -p "$WALK_ROOT" "$WALK_DISK" "$WALK_EVIDENCE"
if [[ "${WALK_FEATURES:-}" == local-retry ]]; then
  bash "$kit/run-native.sh"
  exit
fi
hdiutil create -quiet -size 768m -fs APFS -type SPARSE -volname "Walk fixture" "$RUNNER_TEMP/landed-volume"
hdiutil attach -quiet -nobrowse -mountpoint "$WALK_DISK" "$RUNNER_TEMP/landed-volume.sparseimage"
cleanup() {
  if [[ -f "$RUNNER_TEMP/landed-original-hosts" ]]; then
    sudo cp "$RUNNER_TEMP/landed-original-hosts" /etc/hosts
    sudo dscacheutil -flushcache
  fi
  hdiutil detach -quiet "$WALK_DISK" || true
}
trap cleanup EXIT
printf '%s\n' "$GITHUB_RUN_ID" > "$WALK_DISK/disposable-volume.txt"
if ! command -v qemu-system-aarch64 >/dev/null; then brew install qemu; fi
bash "$kit/guest/linux-on-hosted-mac.sh" v24.22.0 bash "$kit/run-native.sh"
