#!/bin/bash
# One run in a throwaway checkout: build, put the made-up codex in, walk the hidden app.
set -u
ROOT=$(pwd -P); R=$(mktemp -d "${TMPDIR:-/tmp}/tabs-XXXXXX"); R=$(cd "$R" && pwd -P); NODE=$(command -v node)
mkdir -p $R/bin $R/out; cp apps/desktop/zz-walk/fake-codex.mjs $R/
printf '#!/bin/sh\nFAKE_LOG_DIR=%s exec %s %s/fake-codex.mjs "$@"\n' "$R" "$NODE" "$R" > $R/bin/codex; chmod +x $R/bin/codex
PKG=$(cd apps/desktop && $NODE -p "require('path').dirname(require.resolve('@openai/codex-darwin-arm64/package.json'))"); BIN="$PKG/vendor/aarch64-apple-darwin/bin/codex"
REALBIN=$(cd "$(dirname "$BIN")" && pwd -P)/codex
case "$REALBIN" in "$ROOT"/*) ;; *) echo "STOP: the codex binary is outside this run's checkout; not replacing it"; exit 3;; esac
rm -f "$REALBIN" && cp $R/bin/codex "$REALBIN" && chmod +x "$REALBIN"
( cd apps/desktop && nice -n 10 pnpm run build > $R/build.log 2>&1 && nice -n 10 pnpm run build:phone >> $R/build.log 2>&1 ) || { tail -20 $R/build.log; exit 1; }
( cd apps/desktop/zz-walk && WALK_DIR=$R WALK_PORT=$1 $NODE walk.mjs ) | grep -E "STEP|WALK|LEFTOVER" | cut -c1-900
mkdir -p "$WALK_OUT" && cp -R $R/out/. "$WALK_OUT"/
