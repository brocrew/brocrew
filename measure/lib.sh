here=$PWD; export OUT="$here/out" REPO="$here/repo" APP=/Applications/BroCrew.app; A="$OUT/data"; mkdir -p "$OUT"
say() { echo "$(date -u +%T) $*" | tee -a "$OUT/walk.log"; }
w() { node measure/ui.mjs "$@" 2>&1 | grep -v "^ *at " | tee -a "$OUT/walk.log"; }
b() { node measure/browser.mjs "$@" 2>&1 | tee -a "$OUT/walk.log"; }
f() { node measure/files.mjs "$*" 2>&1 | tee -a "$OUT/walk.log"; }
log() { tail -n +"${SEEN:-1}" "$OUT/standin/standin.log" | cut -c12-19,25-180 | grep -vE "plugins|analytics|ps/mcp|wham/(settings|usage)" | tail -15 | tee -a "$OUT/walk.log"; SEEN=$(($(wc -l < "$OUT/standin/standin.log") + 1)); }
start() { BROCREW_SKIP_UPDATE_CHECK=1 CODEX_CA_CERTIFICATE="$OUT/standin/ca.pem" NODE_EXTRA_CA_CERTS="$OUT/standin/ca.pem" nohup "$APP/Contents/MacOS/BroCrew" --use-mock-keychain --remote-debugging-port=9457 --inspect=127.0.0.1:9458 "--user-data-dir=$A" >> "$OUT/app.out" 2>&1 & for i in $(seq 1 120); do curl -s http://127.0.0.1:9457/json | grep -q '"type": "page"' && break; sleep 2; done; sleep 15; b hook; }
stop() { pkill -TERM -f "^$APP/Contents/MacOS/BroCrew"; sleep 8; pkill -9 -f "$APP/Contents/"; sleep 3; }
install_app() { m=$(mktemp -d); hdiutil attach -readonly -nobrowse -mountpoint "$m" candidate/*.dmg >/dev/null && ditto "$m/BroCrew.app" "$APP" && hdiutil detach "$m" >/dev/null; say "installed $(defaults read "$APP/Contents/Info" CFBundleShortVersionString)"; }
