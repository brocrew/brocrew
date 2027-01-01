#!/usr/bin/env bash
set -euo pipefail

tag=$1
install -m 600 -o walk -g walk /walk-public-key /home/walk/.ssh/authorized_keys
loginctl enable-linger walk
runuser -u walk -- git -C /home/walk/shelf init -q
printf 'Fictional shelf %s\n' "$tag" > /home/walk/shelf/inventory.txt

fake_claude=$(printf '%s-%s-%s' sk ant fictional-local-walk)
printf '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8765","ANTHROPIC_API_KEY":"%s","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"}}\n' "$fake_claude" > /etc/claude-code/managed-settings.json
printf 'openai_base_url = "http://127.0.0.1:8765/v1"\n' > /etc/codex/config.toml

cat > /etc/systemd/system/walk-model.service <<SERVICE
[Service]
Environment=WALK_SERVER=$tag
ExecStart=/usr/bin/node /opt/walk/mock.mjs 8765 /var/log/walk-model.log
Restart=on-failure
[Install]
WantedBy=multi-user.target
SERVICE
systemctl daemon-reload
systemctl enable --now walk-model.service
systemctl is-active --quiet walk-model.service
