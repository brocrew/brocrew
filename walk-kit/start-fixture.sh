#!/usr/bin/env bash
set -euo pipefail
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = github-hosted

mkdir -p out certs
cd certs
printf '[req]\ndistinguished_name=d\n[d]\n' > openssl.cnf
MSYS_NO_PATHCONV=1 openssl req -config openssl.cnf -x509 -newkey rsa:2048 -nodes \
  -keyout ca.key -out ca.pem -days 2 -subj "/CN=Hosted Stand-in CA" \
  -addext basicConstraints=critical,CA:TRUE 2>/dev/null
MSYS_NO_PATHCONV=1 openssl req -config openssl.cnf -newkey rsa:2048 -nodes \
  -keyout leaf.key -out leaf.csr -subj "/CN=api.anthropic.com" 2>/dev/null
printf 'subjectAltName=DNS:api.anthropic.com,DNS:platform.claude.com,DNS:api.openai.com,DNS:chatgpt.com,DNS:auth.openai.com,DNS:brocrew.app\nextendedKeyUsage=serverAuth\n' > ext.cnf
openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out leaf.pem -days 2 -extfile ext.cnf 2>/dev/null
cd ..

# A provider call without the proxy must fail closed on this disposable runner.
hosts=(api.anthropic.com platform.claude.com api.openai.com chatgpt.com auth.openai.com)
if [ "$RUNNER_OS" = Windows ]; then
  MSYS_NO_PATHCONV=1 certutil -addstore -f Root 'certs\ca.pem' >/dev/null
  for host in "${hosts[@]}"; do
    printf '127.0.0.1 %s\n' "$host" >> /c/Windows/System32/drivers/etc/hosts
  done
else
  for host in "${hosts[@]}"; do
    printf '127.0.0.1 %s\n' "$host" | sudo tee -a /etc/hosts >/dev/null
  done
fi

SCRIPT="$1" node "$(dirname "$0")/standin.mjs" 8765 out/standin.log certs > out/standin.out 2>&1 &
echo "$!" > certs/standin.pid
for attempt in {1..12}; do
  if [ -f out/standin.log ] && grep -q listening out/standin.log; then exit 0; fi
  sleep 1
done
exit 1
