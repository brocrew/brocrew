#!/usr/bin/env bash
set -euo pipefail
node=$1
scratch=$2
desktop=$3
work=$4
out=$5
claude=$6
real=$7
runner=$8
ip link set lo up
if curl --noproxy '*' -sSk --connect-timeout 2 "https://$real/" -o /dev/null; then
  echo 'The real provider address answered. App launch was skipped.'
  exit 9
fi
test -z "$(ip route show default)"
echo 'No default route; real provider address unreachable. Only the loopback stand-in is available.'
runuser -u "$runner" -- "$node" "$scratch/standin.mjs" "$work" 19691 &
mock=$!
trap 'kill "$mock" 2>/dev/null || true; wait "$mock" 2>/dev/null || true' EXIT
for ((i=0; i<30; i++)); do
  if [[ -f "$work/standin.log" ]]; then break; fi
  sleep 1
done
test -f "$work/standin.log"
runuser -u "$runner" -- timeout 390 xvfb-run -a -s '-screen 0 1600x1000x24' "$node" "$scratch/drive.mjs" "$desktop" "$work/data" "$work/home" "$work" "$out" "$claude"
