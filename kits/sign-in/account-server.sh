#!/usr/bin/env bash
# as root on a throwaway server: made-up accounts instead of a key, and the providers' addresses answered on this machine
set -euo pipefail
printf '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8765","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1","NODE_EXTRA_CA_CERTS":"/opt/walk/ca.pem"}}\n' > /etc/claude-code/managed-settings.json
printf '127.0.0.1 auth.openai.com platform.claude.com console.anthropic.com claude.ai claude.com code.claude.com\n' >> /etc/hosts
for host in auth.openai.com platform.claude.com console.anthropic.com claude.ai claude.com code.claude.com api.anthropic.com api.openai.com chatgpt.com; do
  addresses=$(getent ahostsv4 "$host" | awk '{ print $1 }' | sort -u)
  [ "$addresses" = 127.0.0.1 ] || { echo "$host is not confined to loopback"; exit 2; }
done
mkdir -p /var/lib/walk; echo 0 > /var/lib/walk/valid-claude; echo 0 > /var/lib/walk/valid-codex; cd /opt/walk
openssl req -x509 -newkey rsa:2048 -nodes -days 3 -keyout ca.key -out ca.pem -subj '/CN=Made-up walk CA' 2> /dev/null
openssl req -newkey rsa:2048 -nodes -keyout leaf.key -out leaf.csr -subj '/CN=chatgpt.com' 2> /dev/null
printf 'subjectAltName=DNS:chatgpt.com,DNS:auth.openai.com,DNS:api.openai.com,DNS:api.anthropic.com,DNS:platform.claude.com,DNS:console.anthropic.com\nbasicConstraints=CA:FALSE\n' > leaf.ext
openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 3 -extfile leaf.ext -out leaf.pem 2> /dev/null
cp ca.pem /usr/local/share/ca-certificates/walk.crt; update-ca-certificates > /dev/null 2>&1; chmod 644 ca.pem
printf '[Service]\nExecStart=/usr/bin/node /opt/walk/tls.mjs\nRestart=on-failure\n' > /etc/systemd/system/walk-tls.service; systemctl daemon-reload; systemctl start walk-tls.service; sleep 1; systemctl is-active walk-tls.service
curl -s -o /dev/null -w 'renewal answers %{http_code}\n' -X POST https://auth.openai.com/oauth/token
