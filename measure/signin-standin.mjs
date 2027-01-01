// Stand-in for OpenAI's sign-in and model addresses, on 127.0.0.1. Test aid only; every value is made up.
// Each sign-in gets a new number N; tokens say who (account) and which sign-in (N). Files in <dir> steer it:
//   refuse-below: a number; model calls and renewals with a sign-in numbered below it are refused.
// Serves https on 443 for the provider names, which the throwaway runner's hosts file points here.
// usage: sudo node signin-standin.mjs <dir>   (<dir> holds leaf.key and leaf.pem)
import { createServer } from 'node:https'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
const [dir] = process.argv.slice(2)
const note = (line) => appendFileSync(`${dir}/standin.log`, `${new Date().toISOString()} ${line}\n`)
const num = (name, or) => { try { return +readFileSync(`${dir}/${name}`, 'utf8') || or } catch { return or } }
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (n) => `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ made_up_signin: n, exp: Math.floor(Date.now() / 1000) + 8 * 3600, email: 'walk@example.invalid', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus', chatgpt_account_id: 'made-up-walk-account', chatgpt_user_id: 'made-up-walk-user' } })}.bm90LXJlYWw`
const signInOf = (token) => { try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url')).made_up_signin ?? null } catch { return null } }
const tokens = (n) => ({ id_token: jwt(n), access_token: jwt(n), refresh_token: `rt-made-up-${n}-not-real` })
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
let turns = 0
const answer = async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c)
  let raw = Buffer.concat(chunks)
  if (req.headers['content-encoding'] === 'zstd') raw = (await import('node:zlib')).zstdDecompressSync(raw)
  const text = raw.toString('utf8'), url = new URL(req.url, `https://${req.headers.host}`), path = url.pathname
  let body = {}; try { body = JSON.parse(text) } catch { body = Object.fromEntries(new URLSearchParams(text)) }
  const bearer = req.headers.authorization?.replace(/^Bearer /, ''), who = bearer ? (signInOf(bearer) === null ? 'NOT-MADE-UP' : `signin-${signInOf(bearer)}`) : 'none'
  const floor = num('refuse-below', 0)
  if (path === '/oauth/token') {
    if (body.grant_type === 'authorization_code') {
      if (!/^code-made-up-\d+$/.test(body.code ?? '')) { note('token: a code that is not ours, refused'); return json(res, 400, { error: 'invalid_grant' }) }
      const n = +body.code.split('-').at(-1); note(`token: sign-in ${n} finished`); return json(res, 200, tokens(n))
    }
    if (body.grant_type === 'refresh_token') {
      const n = +(/^rt-made-up-(\d+)-not-real$/.exec(body.refresh_token ?? '')?.[1] ?? NaN)
      if (!(n >= floor)) { note(`renewal of sign-in ${n}: REFUSED`); return json(res, 401, { error: { code: 'refresh_token_expired', message: 'Stand-in: made-up sign-in ended' } }) }
      note(`renewal of sign-in ${n}: granted`); return json(res, 200, tokens(n))
    }
    note(`token: ${body.grant_type} -> 400`); return json(res, 400, { error: 'unsupported_grant_type' })
  }
  if (path === '/oauth/revoke') { note('revoke'); return json(res, 200, {}) }
  note(`${req.method} ${url.hostname}${path} ${who}`)
  if (who === 'NOT-MADE-UP') return json(res, 401, { error: { message: 'Stand-in: made-up sign-ins only' } })
  if (bearer && signInOf(bearer) < floor) { note(`  refused ${who}`); return json(res, 401, { error: { code: 'token_revoked', message: 'Your authentication token has been invalidated. Please sign in again.' } }) }
  if (path.endsWith('/accounts/check')) return json(res, 200, { accounts: [{ id: 'made-up-walk-account', workspace_backend_origin: 'https://chatgpt.com', account_routing_override: 'NO_CONSTRAINT' }], default_account_id: 'made-up-walk-account' })
  if (req.method === 'GET' && path.endsWith('/responses')) return json(res, 426, {})
  if (path.endsWith('/models')) return json(res, 200, { models: [] })
  if (req.method === 'POST' && path.endsWith('/responses')) {
    const n = ++turns, id = `resp_${n}`
    const said = (body.input ?? []).filter((i) => i.type === 'message' && i.role === 'user').map((i) => (i.content ?? []).map((p) => p.text ?? '').join('').split('\n\n—\nThis app adds')[0].trim().split('\n\n').at(-1)).filter((t) => t && !t.startsWith('<') && !t.startsWith('# AGENTS'))
    const last = said.at(-1) ?? ''
    note(`turn ${n} ${who}: ${JSON.stringify(last.slice(0, 120))}`)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    send({ type: 'response.created', response: { id } })
    const slow = /SLOW(\d+)/.exec(last)
    if (slow) await new Promise((ok) => setTimeout(ok, +slow[1] * 1000))
    send({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text: `Stand-in answer to "${last.slice(0, 60)}", asked with ${who}.` }] } })
    send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
    return res.end()
  }
  return json(res, 404, {})
}
const tls = { key: readFileSync(`${dir}/leaf.key`), cert: readFileSync(`${dir}/leaf.pem`) }
for (const host of ['127.0.0.1', '::1']) createServer(tls, answer).on('tlsClientError', (e) => note(`tls: ${e.code}`)).listen(443, host, () => note(`listening on ${host}`))
