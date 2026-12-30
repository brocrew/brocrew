#!/bin/bash
# The app as built on this disposable Mac, with its own user folder, its own keychain and a made-up login.
# usage: walk.sh <app> <label>
set -euo pipefail
APP=$1; LABEL=$2; PART=$2; ROOT=$HOME/walk; WORK=$ROOT/$LABEL; H=$WORK/home; S=$WORK/standin; HERE=$(dirname "$0")
mkdir -p "$H/.local/bin" "$H/Library/Keychains" "$H/Library/Preferences" "$S" "$OUT"
mkdir -p "$H/real"; cp "$CLAUDE_EXE" "$H/real/claude"; chmod +x "$H/real/claude"
# Claude Code as it is, except that `auth login` signs in with a made-up login at once: no browser is opened.
cat > "$H/.local/bin/claude" <<EOF
#!/bin/bash
if [ "\$1 \$2" = "auth login" ]; then
  echo "SIGN-IN STARTED" >> "$S/signins.log"; M=\$(cat "$S/login-mode" 2>/dev/null)
  [ "\$M" = hang ] && exec sleep 600
  [ "\$M" = slow ] && sleep 25
  sleep 8  # as long as a person needs at least
  gen=\$(( \$(cat "$S/ended-claude" 2>/dev/null || echo 0) + 5 )); ends=\$(( (\$(date +%s) + 28800) * 1000 ))
  made="{\\"claudeAiOauth\\":{\\"accessToken\\":\\"sk-ant-oat01-made-up-walk-\$gen-not-real\\",\\"refreshToken\\":\\"sk-ant-ort01-made-up-walk-\$gen-not-real\\",\\"expiresAt\\":\$ends,\\"scopes\\":[\\"user:inference\\",\\"user:profile\\",\\"user:sessions:claude_code\\"],\\"subscriptionType\\":\\"max\\",\\"rateLimitTier\\":\\"default_claude_max_5x\\"}}"
  export HOME="$H"; K="$H/Library/Keychains/login.keychain-db"
  /usr/bin/security delete-generic-password -a "$USER" -s "Claude Code-credentials" "\$K" > /dev/null 2>&1
  /usr/bin/security add-generic-password -A -a "$USER" -s "Claude Code-credentials" -w "\$made" "\$K" || exit 1
  echo "\$(date -u +%FT%TZ) MADE-UP SIGN-IN as login-\$gen" >> "$S/signins.log"; echo "Login successful."; exit 0
fi
exec "$H/real/claude" "\$@"
EOF
chmod +x "$H/.local/bin/claude"; : > "$S/signins.log"
# A test start is shut off from the Mac's sign-in; this one, first on its PATH, asks the made-up keychain of this walk.
printf '#!/bin/bash\nHOME="%s" exec /usr/bin/security "$@"\n' "$H" > "$H/.local/bin/security"; chmod +x "$H/.local/bin/security"
KC=$H/Library/Keychains/login.keychain-db
HOME=$H security create-keychain -p made-up "$KC"; HOME=$H security default-keychain -s "$KC"; HOME=$H security list-keychains -d user -s "$KC"
HOME=$H security unlock-keychain -p made-up "$KC"; HOME=$H security set-keychain-settings "$KC"
HOME=$H security list-keychains | grep -v -e "$H/" -e /Library/Keychains/System.keychain && { echo 'another keychain is visible; stopping'; exit 1; }
O=$(command -v openssl); cd "$S"
printf 'subjectAltName=DNS:api.anthropic.com,DNS:platform.claude.com,DNS:console.anthropic.com,DNS:api.openai.com,DNS:chatgpt.com,DNS:auth.openai.com\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > ext.cnf
"$O" req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 2 -subj '/CN=Made-up walk CA' 2>/dev/null
"$O" req -newkey rsa:2048 -nodes -keyout leaf.key -out leaf.csr -subj '/CN=api.anthropic.com' 2>/dev/null
"$O" x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ext.cnf -out leaf.pem 2>/dev/null
rm -f ca.key leaf.csr ext.cnf; : > standin.log; cd - > /dev/null
# The providers' names lead to this Mac itself, whatever asks for them.
for h in api.anthropic.com platform.claude.com console.anthropic.com claude.ai statsig.anthropic.com api.openai.com chatgpt.com auth.openai.com; do echo "127.0.0.1 $h" | sudo tee -a /etc/hosts > /dev/null; done
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder || true
curl -s -m 5 https://api.anthropic.com > /dev/null && { echo 'the provider can be reached; stopping'; exit 1; }
echo 'the providers cannot be reached from here'
[ "$PART" = cuts ] && SI=standin-cuts.mjs || SI=standin.mjs; cp "$HERE/scripts-claude.json" "$HERE/scripts.json" "$S/"; [ "$SI" = standin.mjs ] || cp "$HERE/$SI" "$HERE/standin.mjs"
sudo env DIRECT_PORT=443 "$(command -v node)" "$HERE/$SI" "$S" 19691 2> "$S/err.txt" & P=$!
sleep 2; cat "$S/standin.log" "$S/err.txt"
# Nothing here reaches ElevenLabs or WhatsApp: their names lead to this Mac, where nothing answers.
for h in api.elevenlabs.io web.whatsapp.com; do echo "127.0.0.1 $h" | sudo tee -a /etc/hosts > /dev/null; done; sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder || true
curl -s -m 5 https://api.elevenlabs.io > /dev/null && { echo 'ElevenLabs can be reached; stopping'; exit 1; }
PLUGINS="$H/Library/Application Support/@brobot2/plugins"
export PLUGINS
PHASE=fresh node "$HERE/drive-dictation.mjs" "$APP" "$WORK" "$LABEL" || true
PHASE=down node "$HERE/drive-dictation.mjs" "$OLD_APP" "$WORK" "$LABEL" || true
sudo kill $P || true
