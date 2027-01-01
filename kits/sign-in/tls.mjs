// The providers' own addresses, on a throwaway server only: a certificate made there, made-up sign-ins, and no way out.
// A renewal is always refused: the sign-in has run out for good, until somebody signs in there again.
import https from 'node:https'
import http from 'node:http'
import { appendFileSync, readFileSync } from 'node:fs'
const note = (line) => appendFileSync('/var/log/walk-model.log', `${new Date().toISOString()} TLS ${line}\n`)
const holds = () => { try { return readFileSync('/var/lib/walk/valid-codex', 'utf8').trim() } catch { return '' } }
const numberOf = (req) => { try { return String(JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1], 'base64url')).made_up_gen) } catch { return 'none' } }
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const server = https.createServer({ key: readFileSync('/opt/walk/leaf.key'), cert: readFileSync('/opt/walk/leaf.pem') }, (req, res) => {
  const host = String(req.headers.host).split(':')[0], path = req.url.split('?')[0]; note(`${req.method} ${host}${path}`)
  if (/\/oauth\/token$/.test(path)) return host === 'auth.openai.com' ? json(res, 401, { error: { code: 'refresh_token_expired', message: 'Stand-in: made-up login ended' } }) : json(res, 400, { error: 'invalid_grant' })
  if (/responses$|\/messages/.test(path)) { const on = http.request({ host: '127.0.0.1', port: 8765, method: req.method, path: /responses$/.test(path) ? '/v1/responses' : req.url, headers: req.headers }, (back) => { res.writeHead(back.statusCode, back.headers); back.pipe(res) }); on.on('error', () => res.destroy()); return void req.pipe(on) }
  if (host === 'chatgpt.com' && numberOf(req) !== holds()) return json(res, 401, { error: { code: 'token_expired', message: 'Provided authentication token is expired.' } })
  if (path === '/backend-api/wham/accounts/check') return json(res, 200, { accounts: [{ id: 'made-up-walk-account', workspace_backend_origin: 'https://chatgpt.com', account_routing_override: 'NO_CONSTRAINT' }], default_account_id: 'made-up-walk-account' })
  if (path.endsWith('/models')) return json(res, 200, { models: [] })
  return json(res, host === 'api.anthropic.com' ? 200 : 404, {})
})
server.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'))
server.listen(443, '127.0.0.1', () => note('listening'))
