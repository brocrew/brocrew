#!/usr/bin/env bash
set -euo pipefail
binary=$(find "$HOME/.brocrew/codex" -path '*/vendor/*' -name codex -type f -print -quit)
test -n "$binary"
printf '%s-%s' sk fictional-local-walk | CODEX_HOME="$HOME/.brocrew/codex-home" "$binary" login --with-api-key
