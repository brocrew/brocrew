#!/bin/bash
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 9
label=$1 source=$2 tree=$3 version=$4
T="$RUNNER_TEMP"
if [ "$RUNNER_OS" = Windows ]; then T="$(cygpath -u "$T")"; fi
mkdir -p "$T/$label" "$T/evidence"
cd "$label-source"
git show -s --format='%H %T' > "$T/$label/source.txt"
test "$(git rev-parse HEAD)" = "$source"
test "$(git rev-parse 'HEAD^{tree}')" = "$tree"
if [ "$RUNNER_OS" = Windows ]; then
  export npm_config_package_import_method=copy
  command=package:win
  output=apps/desktop/dist/win-unpacked
else
  command=package:mac-beta
  output=apps/desktop/dist/mac-arm64/BroCrew.app
fi
pnpm install --frozen-lockfile > "$T/evidence/$label-install.log" 2>&1 || { tail -60 "$T/evidence/$label-install.log"; exit 1; }
pnpm --filter @brobot2/desktop "$command" --dir "-c.extraMetadata.version=$version" --publish never \
  > "$T/evidence/$label-build.log" 2>&1 || { tail -60 "$T/evidence/$label-build.log"; exit 1; }
test -d "$output"
mv "$output" "$T/$label/"
