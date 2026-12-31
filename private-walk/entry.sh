#!/bin/bash
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 9
test "$#" = 2
PRODUCT=7b791704165c39b791218de7f60aecb0382d799f
PRODUCT_TREE=0bea9b80da9e9f4734ac55ee06fa31c203bb5d98
BASE=2de95234c7b4aae789771be8ad7e35ed0cee667b
BASE_TREE=13d8a3cbc1c7d6332225fad0c3f3563c3057005b
test "$(git rev-parse HEAD)" = "$PRODUCT"
test "$(git rev-parse 'HEAD^{tree}')" = "$PRODUCT_TREE"

absolute_executable() {
  local candidate=$1
  if [ "$RUNNER_OS" = Windows ]; then
    candidate=$(cygpath -au "$candidate")
    test -f "$candidate"
    cygpath -aw "$candidate"
  else
    test -x "$candidate"
    printf '%s/%s\n' "$(cd "$(dirname "$candidate")" && pwd -P)" "$(basename "$candidate")"
  fi
}
APP_EXE=$(absolute_executable "$1")
BASE_EXE=$(absolute_executable "$2")
test "$APP_EXE" != "$BASE_EXE"
mkdir -p "$RUNNER_TEMP/evidence"
printf '%s %s\n%s %s\n' "$PRODUCT" "$PRODUCT_TREE" "$BASE" "$BASE_TREE" > "$RUNNER_TEMP/evidence/pins.txt"
export PLAYWRIGHT_BROWSERS_PATH="$RUNNER_TEMP/walk-browsers"
if [ "$RUNNER_OS" = Windows ]; then
  python -I - <<'PYTHON'
from pathlib import Path

# Git for Windows may export a tree-relative archive with CRLF. WSL runs these scripts as Unix files.
for script in Path("private-walk").rglob("*.sh"):
    data = script.read_bytes()
    normalized = data.replace(b"\r\n", b"\n")
    if data != normalized:
        script.write_bytes(normalized)
PYTHON
fi
bash private-walk/tools.sh
{
  printf 'PRODUCT=%s\nPRODUCT_TREE=%s\nBASE=%s\nBASE_TREE=%s\nWALK_TARGET=%s\n' "$PRODUCT" "$PRODUCT_TREE" "$BASE" "$BASE_TREE" "$PRODUCT"
  printf 'APP_EXE=%s\nBASE_EXE=%s\n' "$APP_EXE" "$BASE_EXE"
  printf 'PLAYWRIGHT_BROWSERS_PATH=%s\n' "$RUNNER_TEMP/walk-browsers"
  printf 'BROCREW_SKIP_UPDATE_CHECK=1\nWALK_PREPARED=1\n'
} >> "$GITHUB_ENV"
