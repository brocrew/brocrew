// A stand-in for the model providers, on this machine only. Every login, key and answer is made up.
// usage: node standin.mjs <folder with leaf.key, leaf.pem> <port>
// Files in that folder steer it: `ended` holds the newest login generation it refuses, and
// `renewal` says what a renewal gets: ok (also when missing), down (503), refused, or offline (no
// connection to any host, as on a computer whose network is not back yet).
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'

const [dir, port] = [process.argv[2], Number(process.argv[3])]
const HOSTS = new Set(['api.anthropic.com', 'platform.claude.com', 'console.anthropic.com', 'api.openai.com', 'chatgpt.com', 'auth.openai.com'])
const read = (name, or) => { try { return fs.readFileSync(`${dir}/${name}`, 'utf8').trim() } catch { return or } }
/** Each provider can be steered on its own: `renewal-codex` before `renewal`. */
const of = (name, host, or) => read(`${name}-${/openai|chatgpt/.test(host) ? 'codex' : 'claude'}`, read(name, or))
const log = (line) => fs.appendFileSync(`${dir}/standin.log`, `${new Date().toISOString()} ${line}\n`)
const jwtGen = (value) => {
  const part = String(value ?? '').split('.')
  if (part.length !== 3 || part[2] !== 'bm90LXJlYWw') return null
  try { return JSON.parse(Buffer.from(part[1], 'base64url')).made_up_gen ?? null } catch { return null }
}
const genOf = (value) => Number(/^sk-ant-oat01-made-up-walk-(\d+)-not-real$/.exec(value ?? '')?.[1] ?? jwtGen(value) ?? 0)
export const madeJwt = (gen, seconds) => {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ made_up_gen: gen, exp: Math.floor(Date.now() / 1000) + seconds, email: 'walk@example.invalid', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus', chatgpt_account_id: 'made-up-walk-account', chatgpt_user_id: 'made-up-walk-user' } })}.bm90LXJlYWw`
}
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const one of events) res.write(`event: ${one.type}\ndata: ${JSON.stringify(one)}\n\n`)
  res.end()
}
async function bodyOf(req) {
  const chunks = []
  for await (const one of req) chunks.push(one)
  let bytes = Buffer.concat(chunks)
  if (req.headers['content-encoding'] === 'zstd') bytes = zlib.zstdDecompressSync(bytes)
  if (req.headers['content-encoding'] === 'gzip') bytes = zlib.gunzipSync(bytes)
  const text = bytes.toString('utf8')
  try { return JSON.parse(text) } catch { return Object.fromEntries(new URLSearchParams(text)) }
}
let n = 0
async function answer(req, res) {
  const host = (req.headers.host ?? '').split(':')[0]
  const url = new URL(req.url, `https://${host}`)
  const given = req.headers.authorization?.replace(/^Bearer /, '') ?? req.headers['x-api-key']
  const gen = genOf(given)
  const who = given === undefined ? 'none' : gen > 0 ? `login-${gen}` : 'NOT-MADE-UP'
  const body = req.method === 'POST' ? await bodyOf(req) : {}
  log(`${req.method} ${host}${url.pathname} as=${who}${body.model ? ` model=${body.model}` : ''}`)
  if (req.method === 'POST' && /\/oauth\/token$/.test(url.pathname)) {
    const from = Number(/^(?:sk-ant-ort01|rt)-made-up-walk-(\d+)-not-real$/.exec(body.refresh_token ?? '')?.[1] ?? 0)
    const mode = of('renewal', host, 'ok')
    log(`RENEWAL from=${from || 'NOT-MADE-UP'} ${mode}`)
    if (mode === 'down') return json(res, 503, { error: 'unavailable' })
    const codex = host === 'auth.openai.com'
    if (mode === 'refused' || !from)
      return codex ? json(res, 401, { error: { code: 'refresh_token_expired', message: 'Stand-in: made-up login ended' } }) : json(res, 400, { error: 'invalid_grant' })
    const next = from + 1
    return json(res, 200, codex
      ? { id_token: madeJwt(next, 28800), access_token: madeJwt(next, 28800), refresh_token: `rt-made-up-walk-${next}-not-real` }
      : { token_type: 'Bearer', access_token: `sk-ant-oat01-made-up-walk-${next}-not-real`, refresh_token: `sk-ant-ort01-made-up-walk-${next}-not-real`, expires_in: 28800, scope: body.scope })
  }
  // A slow model, so that a second message can wait behind the first.
  if (req.method === 'POST' && /(messages|responses)$/.test(url.pathname)) await new Promise((done) => setTimeout(done, /RUN-\d+/.test(JSON.stringify((body.messages ?? []).slice((body.messages ?? []).findLastIndex((one) => one.role === 'assistant') + 1))) ? 0 : Number(of('slow', host, '0'))))
  if (gen > 0 && gen <= Number(of('ended', host, '0'))) {
    log(`REFUSED 401 login-${gen}`)
    return json(res, 401, host === 'chatgpt.com'
      ? { error: { code: 'token_expired', message: 'Provided authentication token is expired.' } }
      : { type: 'error', error: { type: 'authentication_error', message: 'OAuth token has expired. Please obtain a new token or refresh your existing token.' } })
  }
  const model = body.model ?? 'claude-haiku-4-5-20251001'
  const said = `Hello from the stand-in, as login ${gen}.`
  // Only the newest words of a real turn count, not its history nor a request for a title.
  const all = body.messages ?? body.input ?? []
  const newest = all.slice(all.findLastIndex((one) => one.role === 'assistant') + 1).filter((one) => one.role === 'user')
  if (/(messages|responses)$/.test(url.pathname) && gen > 0 && (body.tools?.length > 0 || body.input) && !/terra/.test(model)) for (const tag of new Set(JSON.stringify(newest).match(/END-\d+/g) ?? [])) log(`ANSWERING ${tag} as login-${gen}`)
  const lastWords = (() => { const c = newest.at(-1)?.content; const t = typeof c === 'string' ? c : (c ?? []).filter((one) => one.type === 'text').at(-1)?.text; return (t ?? (Array.isArray(c) ? c.map((one) => one.type).join('+') : '')).replace(/\s+/g, ' ').slice(-90) })()
  // Steered so, whichever login asks to go on after a cut is refused as well.
  if (url.pathname === '/v1/messages' && gen > 0 && of('goon', host, '0') === '1' && /Continue answering the last message|Check what already happened and whether/.test(JSON.stringify(newest))) {
    log(`REFUSED GO-ON 401 login-${gen}`)
    return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'OAuth token has expired. Please obtain a new token or refresh your existing token.' } })
  }
  for (const one of newest.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'tool_result')) log(`TOOL SAID ${JSON.stringify(one.content).slice(0, 300)}`)
  if (url.pathname === '/v1/messages' && gen > 0 && body.tools?.length > 0) log(`ASKED as login-${gen}: ${lastWords}`)
  if (host === 'api.anthropic.com') {
    if (url.pathname === '/v1/messages/count_tokens') return json(res, 200, { input_tokens: 1 })
    if (url.pathname === '/v1/messages') {
      if (gen === 0) return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'Stand-in: made-up login required' } })
      const base = { id: `msg_${++n}`, type: 'message', role: 'assistant', model, stop_sequence: null }
      if (!body.stream) return json(res, 200, { ...base, content: [{ type: 'text', text: said }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 5 } })
      const names = (body.tools ?? []).map((one) => one.name)
      const parts = all.flatMap((message) => {
        const content = Array.isArray(message.content)
          ? message.content
          : [{ type: 'text', text: message.content }]
        return content.map((part) => ({ role: message.role, ...part }))
      })
      const own = (words) => words.split('\n\n\u2014\nThis app adds')[0]
      const benchTool = /BENCH-(ASK|WORK)-(\d+)/
      const at = names.length ? parts.findLastIndex((part) =>
        part.role === 'user' && part.type === 'text' && benchTool.test(own(part.text)),
      ) : -1
      if (at >= 0) {
        const [, job, tag] = benchTool.exec(own(parts[at].text))
        const calls = new Map(parts.filter((part) => part.type === 'tool_use')
          .map((part) => [part.id, part.name]))
        const results = parts.slice(at + 1).filter((part) => part.type === 'tool_result')
        const finished = results.find((part) => calls.get(part.tool_use_id) !== 'ToolSearch')
        if (finished) {
          const words = typeof finished.content === 'string' ? finished.content
            : (finished.content ?? []).map((part) => part.text ?? '').join(' ')
          log(`${job}-${tag} result: ${words.replace(/\s+/g, ' ').slice(0, 160)}`)
        } else {
          const tool = job === 'ASK' ? 'mcp__brobot__ask_question' : 'mcp__brobot__update_work'
          const search = !names.includes(tool) && names.includes('ToolSearch') && results.length === 0
          const name = search ? 'ToolSearch' : tool
          const input = search ? { query: `select:${tool}`, max_results: 1 } : job === 'ASK'
            ? { who_answers: 'a-person', question: `Fictional reader question ${tag}`, options: ['Keep', 'Change'] }
            : { status: `Fictional reader progress ${tag}` }
          log(`${job}-${tag}: ${name}${search ? ` for ${tool}` : ''}`)
          return sse(res, [
            { type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_bench${n}`, name, input: {} } },
            { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } },
            { type: 'message_stop' },
          ])
        }
      }
      const traffic = JSON.stringify(newest)
      if (/BENCH-STREAM-/.test(traffic) && body.tools?.length) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        send({ type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } })
        send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        // The six initial reporters together offer about 15 deltas per second. The app may batch them.
        for (let i = 0; i < 510 && !res.destroyed; i++) {
          send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `made-up report ${i}. ` } })
          await new Promise((done) => setTimeout(done, 400))
        }
        if (!res.destroyed) {
          send({ type: 'content_block_stop', index: 0 })
          send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } })
          send({ type: 'message_stop' })
          res.end()
        }
        return
      }
      const works = /RUN-\d+/.test(JSON.stringify(newest)) && body.tools?.some((one) => one.name === 'Bash')
      const gives = /GIVE-(\d+)/.exec(JSON.stringify(newest))?.[1]
      if (gives) { log(`GIVES WORK END-${gives}`); return sse(res, [
        { type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_madeup${n}`, name: 'mcp__brobot__give_work', input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ profile: 'brobot', to: 'new', title: 'A made-up piece', conversation_title: 'MADE-UP WORK', definition_of_done: 'It is said.', brief: `Say hello, END-${gives}.`, connectionId: 'claude:sign-in', model: 'haiku' }) } },
        { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } }, { type: 'message_stop' },
      ]) }
      if (works) return sse(res, [
        { type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_madeup${n}`, name: 'Bash', input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(/BACK-\d+/.test(JSON.stringify(newest)) ? { command: 'sleep 300', description: 'A made-up build', run_in_background: true } : { command: 'echo made-up work', description: 'Made-up work' }) } },
        { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } }, { type: 'message_stop' },
      ])
      return sse(res, [
        { type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: said } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
      ])
    }
    if (url.pathname === '/api/oauth/profile' && gen > 0)
      return json(res, 200, { account: { uuid: `00000000-0000-4000-8000-00000000000${gen >= 100 ? 9 : 1}`, ...(gen >= 200 ? {} : { email: gen >= 100 ? 'other@example.invalid' : 'walk@example.invalid' }), display_name: 'Fictional', created_at: '2026-01-01T00:00:00Z' }, organization: { uuid: '00000000-0000-4000-8000-000000000002', organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_5x', billing_type: 'none' } })
    return json(res, 200, {})
  }
  if (url.pathname === '/backend-api/wham/accounts/check')
    return json(res, 200, { accounts: [{ id: 'made-up-walk-account', workspace_backend_origin: 'https://chatgpt.com', account_routing_override: 'NO_CONSTRAINT' }], default_account_id: 'made-up-walk-account' })
  if (url.pathname.endsWith('/models')) return json(res, 200, { models: [] })
  if (req.method === 'POST' && url.pathname.endsWith('/responses')) {
    const id = `resp_${++n}`
    return sse(res, [
      { type: 'response.created', response: { id } },
      { type: 'response.output_item.done', output_index: 0, item: { id: `item_${id}`, status: 'completed', type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: said, annotations: [] }] } },
      { type: 'response.completed', response: { id, usage: { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 } } },
    ])
  }
  return json(res, 404, {})
}
if (port) {
  const inner = https.createServer({ key: fs.readFileSync(`${dir}/leaf.key`), cert: fs.readFileSync(`${dir}/leaf.pem`) }, (req, res) => {
    answer(req, res).catch((error) => { log(`ERROR ${error.message.slice(0, 100)}`); json(res, 500, {}) })
  })
  inner.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'))
  await new Promise((done) => inner.listen(0, '127.0.0.1', done))
  const proxy = http.createServer((req, res) => { log(`BLOCKED plain ${String(req.headers.host).slice(0, 80)}`); res.writeHead(403).end() })
  proxy.on('connect', (req, socket, head) => {
    const host = req.url.split(':')[0]
    socket.on('error', () => {})
    if (of('renewal', host, 'ok') === 'offline') { log(`OFFLINE ${host.slice(0, 80)}`); return socket.destroy() }
    if (!HOSTS.has(host)) {
      log(`BLOCKED ${host.slice(0, 80)}`)
      return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    }
    const upstream = net.connect(inner.address().port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
  })
  proxy.listen(port, '127.0.0.1', () => log(`listening on ${port}`))
}
