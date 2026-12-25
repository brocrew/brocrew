#!/usr/bin/env bash
# usage (as root on a throwaway server): sign-in-made-up.sh <claude|codex> <number>   a made-up sign-in, saved where that program saves its own; the stand-in model then takes only this number
set -euo pipefail; provider=$1; number=$2; mkdir -p /var/lib/walk
runuser -u walk -- env HOME=/home/walk node -e '
const fs = require("fs"), { join, dirname } = require("path"), [provider, number] = process.argv.slice(1), home = process.env.HOME
const save = (file, value) => { fs.mkdirSync(dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 }) }
const part = (one) => Buffer.from(JSON.stringify(one)).toString("base64url"), now = Math.floor(Date.now() / 1000)
if (provider === "claude") {
  save(join(home, ".claude/.credentials.json"), { claudeAiOauth: { accessToken: `sk-ant-oat01-made-up-walk-${number}-not-real`, refreshToken: `sk-ant-ort01-made-up-walk-${number}-not-real`, expiresAt: (now + 28800) * 1000, scopes: ["user:inference", "user:profile", "user:sessions:claude_code"], subscriptionType: "max" } })
} else {
  const token = `${part({ alg: "RS256", typ: "JWT" })}.${part({ made_up_gen: Number(number), exp: now + 28800, email: "walk@example.invalid", "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: "made-up-walk-account", chatgpt_user_id: "made-up-walk-user" } })}.bm90LXJlYWw`
  save(join(home, ".brocrew/codex-home/auth.json"), { auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: token, access_token: token, refresh_token: `rt-made-up-walk-${number}-not-real`, account_id: "made-up-walk-account" }, last_refresh: new Date().toISOString() })
}' "$provider" "$number"
echo "$number" > "/var/lib/walk/valid-$provider"; echo "signed in with made-up number $number"
