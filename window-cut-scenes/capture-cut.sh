#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
scene=$1
before=$2
after=$3
source=$GITHUB_WORKSPACE
out=$RUNNER_TEMP/captures/"$scene"
fixture=$RUNNER_TEMP/"$scene".look.ts
mkdir -p "$out/before" "$out/after"
cp "$source/window-cut-scenes/$scene.look.ts" "$fixture"

capture() {
  local pin=$1
  local stage=$2
  git -C "$source" fetch --no-tags --depth=1 origin "$pin"
  git -C "$source" checkout --detach "$pin"
  git -C "$source" show -s --format='%H %T %P'
  cp "$fixture" "$source/apps/desktop/look/scenes/$scene.look.ts"
  pnpm -C "$source" install --frozen-lockfile
  pnpm -C "$source" --filter @brobot2/desktop exec playwright install chromium
  pnpm -C "$source" run look:capture -- "$scene" "$out/$stage/full.png" --width 1360 --height 920
  rm -- "$source/apps/desktop/look/scenes/$scene.look.ts"
}

capture "$before" before
capture "$after" after
for image in "$out"/before/*.png; do
  name=${image##*/}
  if cmp -s "$image" "$out/after/$name"; then
    printf 'Identical capture: %s\n' "$name"
  else
    printf 'Compare visually: %s\n' "$name"
  fi
done
