// The made-up sign-in this throwaway Mac "already had" in ~/.codex: sign-in 900, its own account.
import { writeFileSync } from 'node:fs'
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const t = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ made_up_signin: 900, exp: Math.floor(Date.now() / 1000) + 86400, email: 'own@example.invalid', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus', chatgpt_account_id: 'made-up-own-account', chatgpt_user_id: 'made-up-own-user' } })}.bm90LXJlYWw`
writeFileSync(process.argv[2], JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: t, access_token: t, refresh_token: 'rt-made-up-900-not-real', account_id: 'made-up-own-account' }, last_refresh: new Date().toISOString() }), { mode: 0o600 })
