#!/usr/bin/env bash
set -euo pipefail
kit=$1
repo=$2
scratch=$3
base=$4
candidate=$5
mkdir -p "$scratch/evidence" "$scratch/tls" "$scratch/seed-home"
cp "$kit"/{drive,standin}.mjs "$scratch/"
npm install --prefix "$scratch" --no-audit --no-fund playwright-core@1.56.1 @anthropic-ai/claude-code@2.1.290
claude=$(find "$scratch/node_modules/@anthropic-ai" -type f -name claude -size +10M -print -quit)
if [[ -z "$claude" ]]; then
  claude="$scratch/node_modules/.bin/claude"
fi
"$claude" --version | tee "$scratch/evidence/provider-program.txt"

# Close the app and provider into a network space with loopback alone. Dependencies were already installed.
printf 'subjectAltName=DNS:api.anthropic.com,DNS:platform.claude.com,DNS:console.anthropic.com,DNS:api.openai.com,DNS:chatgpt.com,DNS:auth.openai.com\nextendedKeyUsage=serverAuth\n' > "$scratch/tls/ext.cnf"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$scratch/tls/ca.key" -out "$scratch/tls/ca.pem" -days 1 -subj '/CN=Fictional reader load CA' 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout "$scratch/tls/leaf.key" -out "$scratch/tls/leaf.csr" -subj '/CN=api.anthropic.com' 2>/dev/null
openssl x509 -req -in "$scratch/tls/leaf.csr" -CA "$scratch/tls/ca.pem" -CAkey "$scratch/tls/ca.key" -CAcreateserial -days 1 -extfile "$scratch/tls/ext.cnf" -out "$scratch/tls/leaf.pem" 2>/dev/null
real=$(getent ahostsv4 api.anthropic.com | awk 'NR == 1 { print $1 }')
test -n "$real"

cp "$kit"/{seed,fictional-pieces}.ts "$repo/apps/desktop/test/helpers/"
pnpm --dir "$repo/apps/desktop" exec esbuild test/helpers/seed.ts --bundle --platform=node --format=cjs --external:better-sqlite3 --external:@anthropic-ai/claude-agent-sdk --outfile=out/bench-seed.cjs
HOME="$scratch/seed-home" SEED_CONVERSATIONS=40 node "$repo/apps/desktop/out/bench-seed.cjs" "$scratch/small" "$repo" | tee "$scratch/evidence/small-seed.log"
HOME="$scratch/seed-home" node "$repo/apps/desktop/out/bench-seed.cjs" "$scratch/seed" "$repo" | tee "$scratch/evidence/seed.log"

product_files=(
  apps/desktop/src/renderer/src/components/RuntimeScreen.vue
  apps/desktop/src/renderer/src/components/TeamWorkspace.vue
  apps/desktop/src/renderer/src/composables/useRuntimeScreenReadings.ts
)
[[ $(git -C "$repo" rev-parse "$candidate^") == "$base" ]]
for source in "$base" "$candidate"; do
  git -C "$repo" restore --source="$source" --worktree -- "${product_files[@]}"
  label=before
  [[ $source != "$candidate" ]] || label=after
  { git -C "$repo" show -s --format='%H %T %P' "$source"; git -C "$repo" diff "$source" -- "${product_files[@]}"; } > "$scratch/evidence/$label-source.txt"
  pnpm --dir "$repo" run build > "$scratch/evidence/$label-build.log" 2>&1 || {
    tail -60 "$scratch/evidence/$label-build.log"
    exit 1
  }
  mv "$repo/apps/desktop/out" "$scratch/$label-build"
done
pnpm --dir "$repo" rebuild:electron > "$scratch/evidence/native.log" 2>&1 || {
  tail -45 "$scratch/evidence/native.log"
  exit 1
}

result=0
for spec in after-preflight before-1 after-1 after-2 before-2; do
  label=${spec%-*}
  work="$scratch/$spec"
  evidence="$scratch/evidence/$spec"
  mkdir -p "$work/data" "$evidence"
  seed="$scratch/seed"
  [[ $spec != after-preflight ]] || seed="$scratch/small"
  cp --reflink=never "$seed/brobot2.sqlite" "$work/data/brobot2.sqlite"
  cp "$scratch/tls"/{leaf.key,leaf.pem,ca.pem} "$work/"
  sync
  sleep 20
  mv "$scratch/$label-build" "$repo/apps/desktop/out"
  status=0
  sudo unshare --net bash "$kit/isolated.sh" "$(command -v node)" "$scratch" "$repo/apps/desktop" "$work" "$evidence" "$claude" "$real" "$(id -un)" > "$evidence/walk.log" 2>&1 || status=$?
  mv "$repo/apps/desktop/out" "$scratch/$label-build"
  cat "$evidence/walk.log"
  cp "$work/standin.log" "$evidence/" || true
  if [[ -r "$work/data/logs/brocrew.log" ]]; then
    cp "$work/data/logs/brocrew.log" "$evidence/brocrew.log"
  fi
  printf '%s\n' "$status" > "$evidence/exit-code"
  rm -rf -- "$work"
  if (( status != 0 )); then
    [[ $spec != after-preflight ]] || exit "$status"
    result=$status
  fi
done
exit "$result"
