#!/usr/bin/env bash
set -euo pipefail
npm install --prefix walk-kit --no-audit --no-fund --no-save playwright-core@1.56.1 @anthropic-ai/claude-agent-sdk-win32-x64@0.3.358
node walk-kit/set-up-windows-claude.mjs
bash walk-kit/start-fixture.sh walk-kit/update-fixture.json
node walk-kit/update.mjs > out/driver.log 2>&1
