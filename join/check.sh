#!/bin/bash
set -euo pipefail
evidence="$RUNNER_TEMP/join-evidence"
test -f "$evidence/head.txt"
test "$(git rev-parse HEAD)" = "$(cat "$evidence/head.txt")"

if [ "$1" = types ]; then
  set +e
  pnpm run typecheck > "$evidence/types.txt" 2>&1
  types=$?
  pnpm run lint > "$evidence/lint.txt" 2>&1
  lint=$?
  echo "typecheck=$types lint=$lint"
  tail -40 "$evidence/types.txt"
  tail -25 "$evidence/lint.txt"
  exit $((types != 0 || lint != 0))
fi

changed() {
  awk -F '\t' '$1 ~ /^[AMR]/ { print $NF }' "$evidence/against-last-trial-paths.tsv" |
    grep -E '^apps/desktop/test/.*\.test\.ts$' || true
}
mapfile -t desktop < <(
  { changed; git ls-files apps/desktop/test | grep -E '(restarted|restart-cut|cut-turn|queued-delivery|queued-message|the-assistant-comes-with-the-app|assistant.*ending|private-page|upgrade-evidence|reminder.*giver).*test\.ts$'; } |
    grep -v '/dom/' | sort -u
)
mapfile -t dom < <(
  { changed; git ls-files apps/desktop/test/dom | grep -E '(prompt-composer|queue|agent-page|phone.*(file|path)|read-aloud|assistant.*(words|pass)|words-typed-during-a-turn|a-message-in-a-record-says-paused).*\.test\.ts$'; } |
    grep '/dom/' | sort -u
)
printf 'Desktop files: %s\nWindow files: %s\n' "${#desktop[@]}" "${#dom[@]}"
printf '%s\n' "${desktop[@]}" > "$evidence/desktop-files.txt"
printf '%s\n' "${dom[@]}" > "$evidence/dom-files.txt"
test "${#desktop[@]}" -gt 0
test "${#dom[@]}" -gt 0
pnpm --filter @brobot2/desktop exec playwright install chromium
set +e
pnpm exec vitest run --project desktop "${desktop[@]}" > "$evidence/desktop.txt" 2>&1
desktop_status=$?
pnpm exec vitest run --project dom "${dom[@]}" > "$evidence/dom.txt" 2>&1
dom_status=$?
tail -45 "$evidence/desktop.txt"
tail -45 "$evidence/dom.txt"
exit $((desktop_status != 0 || dom_status != 0))
