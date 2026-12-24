#!/bin/bash
# As root, in its own network and process space: nothing but this machine can be reached. usage: ns.sh <old|new>
set -uo pipefail; ARM=$1; ip link set lo up; ip link add dead0 type dummy; ip addr add 10.9.9.1/24 dev dead0; ip link set dead0 up; ip route add default dev dead0
for ip in $REAL 1.1.1.1; do curl -sk -m 3 -o /dev/null "https://$ip/" && { echo "THE REAL NETWORK CAN BE REACHED, so nothing is started"; exit 9; }; done; echo "the real network cannot be reached"
WORK=$BASE/$ARM; S=$WORK/standin; H=$WORK/home; mkdir -p "$S" "$H/.local/bin" "$BASE/out/$ARM"; cp "$BASE"/tls/* "$S"/; cp "$CLAUDE_EXE" "$H/.local/bin/claude"; chmod +x "$H/.local/bin/claude"; : > "$S/standin.log"; chown -R runner "$WORK" "$BASE/out"
sudo -u runner "$NODE" "$BASE/standin.mjs" "$S" 19691 2> "$S/err.txt" & sleep 2
sudo -u runner env HOME=/home/runner PATH="$PATH" TOOLS="$TOOLS" OUT="$BASE/out" timeout 1300 xvfb-run -a -s "-screen 0 1280x900x24" "$NODE" "$BASE/cuts.mjs" "$([ $ARM = old ] && echo "$OLDSRC" || echo "$SRC")/apps/desktop" "$WORK" "$ARM"; cat "$S/err.txt"
