#!/usr/bin/env bash
set -euo pipefail

evidence="$RUNNER_TEMP/join-evidence"
test "$(git rev-parse HEAD)" = "$(cat "$evidence/head.txt")"
test "$(git rev-parse 'HEAD^{tree}')" = "$(cat "$evidence/tree.txt")"

if [[ "$1" == static ]]; then
  failed=0
  pnpm run typecheck 2>&1 | tee "$evidence/types.txt" || failed=1
  pnpm run lint 2>&1 | tee "$evidence/lint.txt" || failed=1
  exit "$failed"
fi

joint_tests=(
  a-move-shows-the-hand-over-it-sends.test.ts
  a-moved-request-is-handed-over-after-its-row.test.ts
  the-assistant-hears-one-ending-of-a-cut-turn.test.ts
  a-stop-ends-what-waits-for-resume.test.ts
  client-composer.dom.test.ts
  reading-direction.dom.test.ts
)
git ls-files apps/desktop/test > "$evidence/desktop-test-paths.txt"
{
  git diff --name-only --diff-filter=AM "$(cat "$evidence/base.txt")" HEAD |
    grep -E '^(apps/desktop/test/|packages/(runtime|shared)/test/|scripts/test/).*\.test\.(ts|mjs)$'
  for name in "${joint_tests[@]}"; do
    grep -F "/$name" "$evidence/desktop-test-paths.txt"
  done
} | sort -u > "$evidence/test-files.txt"

mapfile -t desktop < <(grep -v '/dom/' "$evidence/test-files.txt")
mapfile -t dom < <(grep '/dom/' "$evidence/test-files.txt")
[[ ${#desktop[@]} -gt 0 && ${#dom[@]} -gt 0 ]]
printf 'Node files: %s\nWindow files: %s\n' "${#desktop[@]}" "${#dom[@]}"

pnpm --filter @brobot2/desktop exec playwright install chromium
failed=0
for ((from=0; from < ${#desktop[@]}; from += 20)); do
  BROCREW_VITEST_NODE_ONLY=1 pnpm exec vitest run --project '!dom' "${desktop[@]:from:20}" \
    --reporter=default --reporter=json --outputFile.json="$evidence/node-$from.json" \
    2>&1 | tee "$evidence/node-$from.txt" || failed=1
done
for ((from=0; from < ${#dom[@]}; from += 20)); do
  pnpm exec vitest run --project dom "${dom[@]:from:20}" \
    --reporter=default --reporter=json --outputFile.json="$evidence/dom-$from.json" \
    2>&1 | tee "$evidence/dom-$from.txt" || failed=1
done
exit "$failed"
