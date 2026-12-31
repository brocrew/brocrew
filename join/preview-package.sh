#!/usr/bin/env bash
set -euo pipefail

target=$1
if [[ "$target" == win32-x64 ]]; then RUNNER_TEMP="$(cygpath -m "$RUNNER_TEMP")"; fi
evidence="$RUNNER_TEMP/join-evidence"
run_quietly() {
  local name="$1" result=0
  shift
  "$@" >"$evidence/$name.log" 2>&1 || result=$?
  python -I "$evidence/console-summary.py" "$evidence/$name.log"
  printf '%s: exit %s\n' "$name" "$result"
  return "$result"
}

case "$target" in
  darwin-arm64)
    executable="apps/desktop/dist/mac-arm64/BroCrew.app/Contents/MacOS/BroCrew"
    resources="apps/desktop/dist/mac-arm64/BroCrew.app/Contents/Resources"
    extension=dmg
    package_cmd=package:mac-beta
    ;;
  win32-x64)
    executable="apps/desktop/dist/win-unpacked/BroCrew.exe"
    resources="apps/desktop/dist/win-unpacked/resources"
    extension=exe
    package_cmd=package:win
    ;;
  *) exit 2 ;;
esac

case "$2" in
  recovery-tests)
    run_quietly recovery-tests pnpm exec vitest run --project desktop test/recovery/
    ;;
  build)
    run_quietly package pnpm --filter @brobot2/desktop "$package_cmd" "-c.extraMetadata.version=$PACKAGE_VERSION" --publish never
    shopt -s nullglob
    packages=(apps/desktop/dist/*."$extension")
    test "${#packages[@]}" -eq 1
    test -f "$executable"
    printf '%s\n' "${packages[0]}" > "$evidence/package-path.txt"
    app="$GITHUB_WORKSPACE/$executable"
    if [[ "$target" == win32-x64 ]]; then app="$(cygpath -aw "$app")"; fi
    printf 'PREVIEW_APP=%s\n' "$app" >> "$GITHUB_ENV"
    ;;
  seal)
    artifact_root="$RUNNER_TEMP/private-package"
    mkdir -p "$artifact_root"
    package=$(<"$evidence/package-path.txt")
    # Only the sealed package and a checksum receipt ever leave the runner.
    destination="$artifact_root/BroCrew-$PACKAGE_VERSION-$target.$extension.cms"
    openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER \
      -in "$package" -out "$destination" "$evidence/envelope-recipient.pem"
    python -I - "$package" "$destination" <<'PY' | tee "$artifact_root/receipt.txt"
import hashlib
import os
from pathlib import Path
import sys

print("App source:", os.environ["PREVIEW_SOURCE"])
print("App tree:", os.environ["PREVIEW_TREE"])
for name in sys.argv[1:]:
    path = Path(name)
    with path.open("rb") as artifact:
        digest = hashlib.file_digest(artifact, "sha256").hexdigest()
    print(path.name, path.stat().st_size, digest)
PY
    ;;
  rollback-baseline)
    baseline="$RUNNER_TEMP/rollback-baseline"
    git fetch --no-tags origin "$BASELINE_SOURCE"
    git worktree add --detach "$baseline" "$BASELINE_SOURCE"
    test "$(git -C "$baseline" rev-parse HEAD)" = "$BASELINE_SOURCE"
    test "$(git -C "$baseline" rev-parse 'HEAD^{tree}')" = "$BASELINE_TREE"
    install_flags=(--frozen-lockfile)
    if [[ "$target" == win32-x64 ]]; then install_flags+=(--config.package-import-method=copy); fi
    run_quietly baseline-dependencies pnpm --dir "$baseline" install "${install_flags[@]}"
    run_quietly baseline-build pnpm --dir "$baseline" --filter @brobot2/desktop "$package_cmd" --dir "-c.extraMetadata.version=0.2.107" --publish never
    test -f "$baseline/$executable"
    printf 'ROLLBACK_BASELINE_APP=%s\n' "$baseline/$executable" >> "$GITHUB_ENV"
    printf 'PREVIEW_APP=%s\n' "$GITHUB_WORKSPACE/$executable" >> "$GITHUB_ENV"
    printf 'Rollback baseline %s %s: built\n' "$BASELINE_SOURCE" "$BASELINE_TREE"
    ;;
  packaged)
    if [[ "$target" == darwin-arm64 ]]; then
      image=$(<"$evidence/package-path.txt")
      run_quietly packaged node scripts/macos-packaged-check.mjs apps/desktop/dist/mac-arm64/BroCrew.app "$image"
    else
      run_quietly packaged node scripts/windows-packaged-check.mjs apps/desktop/dist/win-unpacked
    fi
    ;;
  recovery-entry)
    run_quietly recovery-entry node scripts/recovery-real-entry-check.mjs --packaged "$executable"
    ;;
  package-plugins)
    npm ci --prefix plugins/chrome --ignore-scripts --no-audit --no-fund
    npm ci --prefix plugins/whatsapp --ignore-scripts --no-audit --no-fund
    export BROCREW_PLUGIN_SOURCE_COMMIT="$PREVIEW_SOURCE"
    export BROCREW_GO="$(node -p "require('node:path').join(process.argv[1], 'bin', process.platform === 'win32' ? 'go.exe' : 'go')" "$(go env GOROOT)")"
    run_quietly chrome-package node plugins/chrome/build.mjs "$RUNNER_TEMP/smoke-plugins/chrome" "$target"
    run_quietly whatsapp-package node plugins/whatsapp/build.mjs "$RUNNER_TEMP/smoke-plugins/whatsapp" "$target"
    ;;
  plugins)
    run_quietly packaged-plugins node scripts/packaged-plugin-service-check.mjs "$resources" "$RUNNER_TEMP/smoke-plugins"
    ;;
  installer-next-start)
    run_quietly installer-next-start node apps/desktop/smoke/windows-installer-next-start.mjs apps/desktop/dist/win-unpacked
    ;;
  *) exit 2 ;;
esac
