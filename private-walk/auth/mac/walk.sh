#!/bin/bash
# The app as built on this throwaway Mac, with its own user folder, its own keychain and a made-up login.
# usage: walk.sh <app> <before|after>
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || { echo 'hosted machines only'; exit 1; }
APP=$1; LABEL=$2; WORK=$RUNNER_TEMP/auth-walk; H=$WORK/home; S=$WORK/standin; HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$H/.local/bin" "$H/real" "$H/.claude" "$H/tmp" "$H/Library/Keychains" "$H/Library/Preferences" "$S" "$OUT"
cp "$CLAUDE_EXE" "$H/real/claude"; chmod +x "$H/real/claude"
# Claude Code as it is, except that it says whose login it is as the walk wants it said.
cat > "$H/.local/bin/claude" <<EOW
#!/bin/bash
case "\$*" in *"auth status"*)
  W=\$(cat "$S/whose" 2>/dev/null || echo a); echo "\$(date -u +%FT%TZ) ASKED WHOSE: \$W" >> "$S/whose.log"
  sleep "\$(cat "$S/whose-wait" 2>/dev/null || echo 0)"
  echo "\$(date -u +%FT%TZ) SAID WHOSE: \$W" >> "$S/whose.log"
  [ "\$W" = a-bare ] && { echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"a@example.invalid"}'; exit 0; }
  [ "\$W" = bare ] && { echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"b@example.invalid"}'; exit 0; }
  [ "\$W" = none ] && { echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}'; exit 0; }
  echo "{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"apiProvider\":\"firstParty\",\"email\":\"\$W@example.invalid\",\"orgId\":\"made-up-org-\$W\"}"; exit 0;;
esac
exec "$H/real/claude" "\$@"
EOW
chmod +x "$H/.local/bin/claude"; : > "$S/whose.log"
# A test start is shut off from the Mac's sign-in; this one, first on its PATH, asks the walk's own keychain.
printf '#!/bin/bash\nHOME="%s" exec /usr/bin/security "$@"\n' "$H" > "$H/.local/bin/security"; chmod +x "$H/.local/bin/security"
KC=$H/Library/Keychains/login.keychain-db
old_default=$(/usr/bin/security default-keychain -d user | sed 's/^[[:space:]]*"//; s/"$//')
keychains=()
while IFS= read -r old; do
  [[ -z "$old" ]] || keychains+=("$old")
done < <(/usr/bin/security list-keychains -d user | sed 's/^[[:space:]]*"//; s/"$//')
P=''
restore() {
  if [[ -n "$P" ]]; then sudo kill "$P" 2>/dev/null || true; fi
  unset CFFIXED_USER_HOME
  if [[ ${#keychains[@]} -gt 0 ]]; then /usr/bin/security list-keychains -d user -s "${keychains[@]}" || true; fi
  if [[ -n "$old_default" ]]; then /usr/bin/security default-keychain -d user -s "$old_default" || true; fi
  /usr/bin/security delete-keychain "$KC" 2>/dev/null || true
}
trap restore EXIT
export -n HOME; REAL_HOME=$HOME; export HOME=$H
security create-keychain -p made-up "$KC"; security default-keychain -s "$KC"; security list-keychains -d user -s "$KC"
security unlock-keychain -p made-up "$KC"; security set-keychain-settings "$KC"
security list-keychains | grep -v -e "$H/" -e /Library/Keychains/System.keychain && { echo 'another keychain is visible; stopping'; exit 1; }
export CFFIXED_USER_HOME="$H"
export HOME=$REAL_HOME
O=$(command -v openssl)
printf 'subjectAltName=DNS:api.anthropic.com,DNS:platform.claude.com,DNS:console.anthropic.com\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$S/ext.cnf"
"$O" req -x509 -newkey rsa:2048 -nodes -keyout "$S/ca.key" -out "$S/ca.pem" -days 2 -subj '/CN=Made-up walk CA' 2>/dev/null
"$O" req -newkey rsa:2048 -nodes -keyout "$S/leaf.key" -out "$S/leaf.csr" -subj '/CN=api.anthropic.com' 2>/dev/null
"$O" x509 -req -in "$S/leaf.csr" -CA "$S/ca.pem" -CAkey "$S/ca.key" -CAcreateserial -days 2 -extfile "$S/ext.cnf" -out "$S/leaf.pem" 2>/dev/null
rm -f "$S/ca.key" "$S/leaf.csr" "$S/ext.cnf"; : > "$S/standin.log"
# The provider's names lead to this Mac itself, whatever asks for them.
hosts='api.anthropic.com platform.claude.com console.anthropic.com claude.ai claude.com statsig.anthropic.com api.openai.com chatgpt.com auth.openai.com openai.com platform.openai.com'
for h in $hosts; do printf '127.0.0.1 %s\n::1 %s\n' "$h" "$h"; done | sudo tee -a /etc/hosts > /dev/null
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder || true
for h in $hosts; do for scheme in http https; do
  ip="$(curl -sk -m 4 -o /dev/null -w '%{remote_ip}' "$scheme://$h/" || true)"
  case "$ip" in ''|127.*|::1) ;; *) echo "$h can be reached; the walk is stopped"; exit 9 ;; esac
done; done
echo 'the provider cannot be reached from here'
sudo "$(command -v node)" "$HERE/../standin.mjs" "$S" 19691 2> "$S/err.txt" & P=$!
sleep 2; cat "$S/standin.log" "$S/err.txt"
rc=0
node "$HERE/drive.mjs" "$APP" "$WORK" "$LABEL" || rc=$?
cp "$S/standin.log" "$S/whose.log" "$S/err.txt" "$OUT/" || true
exit "$rc"
