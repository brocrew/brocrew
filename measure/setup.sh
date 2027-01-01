#!/bin/bash
# On the throwaway runner only: provider names answered by the stand-in here, and a made-up sign-in as "this Mac's own".
set -euo pipefail; umask 077
D="$PWD/out/standin"; mkdir -p "$D"
NAMES="auth.openai.com chatgpt.com api.openai.com ab.chatgpt.com api.anthropic.com platform.claude.com"
for n in $NAMES; do printf '127.0.0.1 %s\n::1 %s\n' "$n" "$n"; done | sudo tee -a /etc/hosts >/dev/null
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder || true
cd "$D"
printf '[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n' > ca.cnf
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj '/CN=walk made-up CA' -config ca.cnf -extensions ca 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout leaf.key -out leaf.csr -subj '/CN=walk stand-in' 2>/dev/null
printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\n' "$(for n in $NAMES; do printf 'DNS:%s,' "$n"; done | sed 's/,$//')" > ext
openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ext -out leaf.pem 2>/dev/null
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.pem || true
cd - >/dev/null
sudo nohup "$(command -v node)" measure/signin-standin.mjs "$D" > "$D/server.out" 2>&1 &
sleep 2
# Nothing may reach the real provider: every name must answer as the stand-in.
for n in $NAMES; do curl -s --cacert "$D/ca.pem" -o /dev/null -w "$n -> %{remote_ip} %{http_code}\n" "https://$n/walk-check" | tee -a out/walk.log; curl -s --cacert "$D/ca.pem" -w '%{remote_ip}' -o /dev/null "https://$n/walk-check" | grep -qxE '127\.0\.0\.1|::1' || { echo "REAL ADDRESS for $n: stop"; exit 1; }; done
mkdir -p "$HOME/.codex"; node measure/own-signin.mjs "$HOME/.codex/auth.json"
