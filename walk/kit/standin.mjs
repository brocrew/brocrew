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
import { loadStep } from './loader.mjs'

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
const genOf = (value) => /^sk-ant-made-up-/.test(value ?? '') ? 1 : Number(/^sk-ant-oat01-made-up-walk-(\d+)-not-real$/.exec(value ?? '')?.[1] ?? jwtGen(value) ?? 0)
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
/** How much of a long answer came through to the model. */
const marks = (t) => `${Buffer.byteLength(t)} bytes ${['BEGINNING', 'MIDDLE-OF-IT', 'THE-END'].filter((w) => t.includes(w)).join(' ')}`.trim()
const scripts = () => JSON.parse(read('scripts-claude.json', '[]')) // written by the walk, which knows the folder's name
/** The update as its own page offers it: only once the walk has put it there. */
function served(req, res, url) {
  const file = `${dir}/update/${decodeURIComponent(url.pathname.split('/').at(-1))}`
  if (!fs.existsSync(file)) return res.writeHead(404).end()
  const size = fs.statSync(file).size, [, from, to] = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '') ?? []
  const start = Number(from ?? 0), end = to ? Number(to) : size - 1
  res.writeHead(from === undefined ? 200 : 206, { 'content-length': end - start + 1, 'accept-ranges': 'bytes', 'content-type': file.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream', ...(from === undefined ? {} : { 'content-range': `bytes ${start}-${end}/${size}` }) })
  fs.createReadStream(file, { start, end }).pipe(res)
}
/** What Claude does for the last message that has a script: one step for each request, its results are what it was given back. */
const LOAD = { test: (text) => /load this pack/i.test(text) && /^- (file|folder): "/m.test(text) }
/** Which conversation asks, what BroCrew told it, and how big the request is: the walk counts these lines. */
function noted(body, provider, texts, told, newest) {
  const who = String(body.metadata?.user_id ?? body.prompt_cache_key ?? '?').replace(/[^0-9a-z]/gi, '').slice(-10)
  const has = (re) => (re.test(told) ? 'yes' : 'no')
  log(`${/^Consolidate the supplied rollout/.test(newest) ? 'MEMORY' : 'REQUEST'} ${provider} conversation=${who} characters=${JSON.stringify(body).length} skills-folder-named=${has(/Shared skills: .+?\. Add or edit/)} evenings-rules=${has(/You plan evenings at Lantern Street/)} cafe=${has(/Food and drink only in the Caf\u00e9 Lumi\u00e8re/)} guide-listed=${has(/lantern-guide/)} hub-tools=${/notes_search|notes__search/.test(JSON.stringify(body)) ? 'yes' : 'no'} newest="${newest.replace(/\s+/g, ' ').slice(0, 110)}"`)
}
const textOfResult = (c) => (typeof c === 'string' ? c : (c ?? []).map((o) => o.text ?? '').join(''))
function claudeLoads(body) {
  const parts = (body.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).map((p) => ({ role: m.role, ...p })))
  const mine = (p) => p.role === 'user' && p.type === 'text' && !p.text.trim().startsWith('<system-reminder') && !/^Tool loaded\.?$/.test(p.text.trim())
  const told = [...(Array.isArray(body.system) ? body.system.map((b) => b.text) : [body.system ?? '']), ...parts.filter((p) => p.type === 'text' && p.role !== 'assistant').map((p) => p.text)].join('\n')
  const at = parts.findLastIndex(mine); if (!(body.tools?.length > 0) || at < 0) return null
  noted(body, 'claude', parts, told, parts[at].text)
  if (!LOAD.test(parts[at].text)) return null
  const names = new Map(parts.filter((p) => p.type === 'tool_use').map((p) => [p.id, p.name]))
  const back = parts.slice(at + 1).filter((p) => p.type === 'tool_result'), results = back.filter((p) => names.get(p.tool_use_id) !== 'ToolSearch').map((p) => textOfResult(p.content))
  const has = (n) => body.tools.some((t) => t.name === n), powershell = process.platform === 'win32' && !has('Bash')
  if (results.length) log(`ANSWER ${results.length}: ${results.at(-1).replace(/\s+/g, ' ').slice(0, results.length === 1 ? 160 : 420)}`)
  const step = loadStep({ mode: read('load', ''), text: parts[at].text, told, results, powershell, namesOffered: true })
  log(`STEP ${results.length + 1}: ${step[0]} ${step[0] === 'call' ? `${step[1]} ${step[2].profile_slug ?? step[2].name ?? step[2].theme?.id}` : step[1].replace(/\s+/g, ' ').slice(0, 220)}`)
  if (step[0] === 'say') return { type: 'text', text: step[1] }
  if (step[0] === 'run') return { type: 'tool_use', name: powershell ? 'PowerShell' : 'Bash', input: { command: step[1], description: results.length ? 'Copy the skills' : 'Unpack and read the pack' } }
  const tool = `mcp__brobot__${step[1]}`
  if (!has(tool) && has('ToolSearch') && back.length === results.length) { log(`  looks up ${tool}`); return { type: 'tool_use', name: 'ToolSearch', input: { query: 'select:mcp__brobot__create_agent,mcp__brobot__save_theme,mcp__brobot__set_theme,mcp__brobot__request_mcp_server', max_results: 5 } } }
  return { type: 'tool_use', name: tool, input: step[2] }
}
function claudeStep(body) {
  const own = (t) => t.split('\n\n\u2014\nThis app adds')[0]
  const parts = (body.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).map((p) => ({ role: m.role, ...p })))
  const at = parts.findLastIndex((p) => p.role === 'user' && p.type === 'text' && !p.text.trim().startsWith('<') && scripts().some(([w]) => own(p.text).includes(w)))
  if (at < 0 || !(body.tools?.length > 0)) return null
  const text = own(parts[at].text), steps = scripts().filter(([w]) => text.includes(w)).sort((a, b) => text.lastIndexOf(b[0]) - text.lastIndexOf(a[0]))[0][1], results = parts.slice(at + 1).filter((p) => p.type === 'tool_result').map((p) => (typeof p.content === 'string' ? p.content : (p.content ?? []).map((o) => o.text ?? '').join(' ')))
  const has = (n) => body.tools.some((t) => t.name === n), step = steps[Math.min(results.length, steps.length - 1)]
  log(`CLAUDE WAS GIVEN ${results.length} (${marks(results.at(-1) ?? '')}): ${JSON.stringify(results.at(-1) ?? '').slice(0, 900)}`)
  if (results.length === 0) log(`CLAUDE HAS ${body.tools.map((t) => t.name).filter((x) => !x.startsWith('mcp')).join(' ')}`)
  if (step[0] === 'say') return { type: 'text', text: step[1] }
  if (step[0] === 'run') return { type: 'tool_use', name: has('Bash') ? 'Bash' : 'PowerShell', input: { command: step[1], description: 'Ein Schritt' } }
  if (step[0] === 'ps') return has('PowerShell') ? { type: 'tool_use', name: 'PowerShell', input: { command: step[1], description: 'Ein Schritt' } } : { type: 'tool_use', name: 'Bash', input: { command: `powershell -NoProfile -Command "${step[1].replaceAll('$', '\\$')}"`, description: 'Ein Schritt' } }
  return { type: 'tool_use', name: step[1], input: step[2] }
}
async function answer(req, res) {
  const host = (req.headers.host ?? '').split(':')[0]
  const url = new URL(req.url, `https://${host}`)
  const given = req.headers.authorization?.replace(/^Bearer /, '') ?? req.headers['x-api-key']
  const gen = genOf(given)
  const who = given === undefined ? 'none' : gen > 0 ? `login-${gen}` : 'NOT-MADE-UP'
  const body = req.method === 'POST' ? await bodyOf(req) : {}
  log(`${req.method} ${host}${url.pathname} as=${who}${body.model ? ` model=${body.model}` : ''}`)
  if (req.method === 'POST' && /\/oauth\/token$/.test(url.pathname)) {
    if (body.grant_type === 'authorization_code') {
      log(`SIGN-IN with ${/^made-up-code/.test(body.code ?? '') ? 'the made-up code' : 'ANOTHER CODE'}`)
      return json(res, 200, { id_token: madeJwt(5, 28800), access_token: madeJwt(5, 28800), refresh_token: 'rt-made-up-walk-5-not-real' })
    }
    if (/token-exchange/.test(body.grant_type ?? '')) return json(res, 200, { access_token: 'sk-made-up-exchanged-not-real' })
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
  if (req.method === 'POST' && /(messages|responses)$/.test(url.pathname)) await new Promise((done) => setTimeout(done, Number(of('slow', host, '0'))))
  if (gen > 0 && gen <= Number(of('ended', host, '0'))) {
    log(`REFUSED 401 login-${gen}`)
    return json(res, 401, host === 'chatgpt.com'
      ? { error: { code: 'token_expired', message: 'Provided authentication token is expired.' } }
      : { type: 'error', error: { type: 'authentication_error', message: 'OAuth token has expired. Please obtain a new token or refresh your existing token.' } })
  }
  if (host === 'claude.ai' && url.pathname === '/install.ps1') return res.writeHead(200, { 'content-type': 'text/plain' }).end(fs.readFileSync(`${dir}/install.ps1`, 'utf8'))
  const model = body.model ?? 'claude-haiku-4-5-20251001'
  if (host === 'brocrew.app') return served(req, res, url)
  const said = `Hello from the stand-in, as login ${gen}.`
  // Only the newest words of a real turn count, not its history nor a request for a title.
  const all = body.messages ?? body.input ?? []
  const newest = all.slice(all.findLastIndex((one) => one.role === 'assistant') + 1).filter((one) => one.role === 'user')
  if (/(messages|responses)$/.test(url.pathname) && gen > 0 && (body.tools?.length > 0 || body.input) && !/terra/.test(model)) for (const tag of new Set(JSON.stringify(newest).match(/END-\d+/g) ?? [])) log(`ANSWERING ${tag} as login-${gen}`)
  if (host === 'api.anthropic.com') {
    if (gen === 0 && given !== undefined) { log('REFUSED a key that is not the good one'); return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) }
    if (url.pathname === '/v1/messages/count_tokens') return json(res, 200, { input_tokens: 1 })
    if (url.pathname === '/v1/messages') {
      if (gen === 0) return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'Stand-in: made-up login required' } })
      const base = { id: `msg_${++n}`, type: 'message', role: 'assistant', model, stop_sequence: null }
      if (!body.stream) return json(res, 200, { ...base, content: [{ type: 'text', text: said }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 5 } })
      const block = claudeLoads(body) ?? claudeStep(body) ?? { type: 'text', text: said }, uses = block.type === 'tool_use'
      return sse(res, [
        { type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: uses ? { type: 'tool_use', id: `toolu_${n}`, name: block.name, input: {} } : { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: uses ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: uses ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
      ])
    }
    if (url.pathname === '/api/oauth/profile' && gen > 0)
      return json(res, 200, { account: { uuid: '00000000-0000-4000-8000-000000000001', email: 'walk@example.invalid', display_name: 'Fictional', created_at: '2026-01-01T00:00:00Z' }, organization: { uuid: '00000000-0000-4000-8000-000000000002', organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_5x', billing_type: 'none' } })
    if (url.pathname.startsWith('/v1/models')) return json(res, 200, { data: [], has_more: false, first_id: null, last_id: null })
    return json(res, 200, {})
  }
  if (url.pathname === '/backend-api/wham/accounts/check')
    return json(res, 200, { accounts: [{ id: 'made-up-walk-account', workspace_backend_origin: 'https://chatgpt.com', account_routing_override: 'NO_CONSTRAINT' }], default_account_id: 'made-up-walk-account' })
  if (url.pathname.endsWith('/models')) return json(res, 200, { models: [] })
  if (req.method === 'POST' && url.pathname.endsWith('/responses')) {
    const id = `resp_${++n}`
    const input = body.input ?? [], textOf = (i) => (Array.isArray(i.content) ? i.content : []).map((p) => p.text ?? '').join('').trim()
    const own = (i) => i.type === 'message' && i.role === 'user' && textOf(i) !== '' && !/^(<|# AGENTS\.md)/.test(textOf(i)), at = input.findLastIndex(own), words = at < 0 ? '' : textOf(input[at]).split('\n\n\u2014\nThis app adds')[0]
    const results = input.slice(at + 1).filter((i) => /_call_output$/.test(i.type)).map((i) => (typeof i.output === 'string' ? i.output : JSON.stringify(i.output)))
    const cell = /Script running with cell ID (\S+?)(?:\s|\\n)/.exec((results.at(-1) ?? '').slice(0, 120))?.[1], done = results.filter((o) => !/Script running with cell ID/.test(o.slice(0, 120))).length
    const told = [body.instructions ?? '', ...input.map((i) => (Array.isArray(i.content) ? textOf(i) : ''))].join('\n')
    noted(body, 'codex', input, told, words)
    const raw = input.slice(at + 1).filter((i) => /_call_output$/.test(i.type)).map((i) => textOfResult(i.output)).filter((o) => !/Script running with cell ID/.test(o.slice(0, 120)))
    const load = LOAD.test(words) ? loadStep({ mode: read('load', ''), text: at < 0 ? '' : textOf(input[at]), told, results: raw, powershell: process.platform === 'win32', namesOffered: true }) : null
    if (load) { if (raw.length) log(`ANSWER ${raw.length}: ${raw.at(-1).replace(/\s+/g, ' ').slice(0, raw.length === 1 ? 160 : 420)}`); log(`STEP ${raw.length + 1}: ${load[0]} ${load[0] === 'call' ? `${load[1]} ${load[2].profile_slug ?? load[2].name ?? load[2].theme?.id}` : load[1].replace(/\s+/g, ' ').slice(0, 220)}`) }
    const steps = scripts().find(([w]) => words.includes(w))?.[1], piece = [...words.matchAll(/(?:piece|This is piece|piece:?) (W\d[\d.]*\d)/g)].at(-1)?.[1] ?? 'none'
    const step = load ?? steps?.[Math.min(done, steps.length - 1)]
    log(`TURN "${words.replace(/\s+/g, ' ').slice(-90)}" answered=${done}${results.length ? ` (${marks(results.at(-1))}) last=${results.at(-1).slice(0, 900)}` : ''} -> ${step ? step.join(' ').slice(0, 120) : 'plain words'}`)
    if (Number(of('slow', host, '0')) === 0 && (cell || (step && step[0] !== 'say'))) {
      const js = step?.[0] === 'run' ? `let r = await tools.exec_command({ cmd: ${JSON.stringify(step[1])}${load && raw.length === 1 && read('ask', '') === 'yes' ? ", sandbox_permissions: 'require_escalated', justification: 'Copy the skills into the shared folder?'" : ''} });\nlet out = '';\nfor (;;) { const o = typeof r === 'string' ? { output: r } : r; out += o.output ?? ''; if (o.session_id === undefined || o.session_id === null) break; r = await tools.write_stdin({ session_id: o.session_id, chars: '', yield_time_ms: 5000 }) }\ntext(out || 'no output')`
        : step?.[0] === 'patch' ? `const r = await tools.apply_patch(${JSON.stringify(step[1])});\ntext(typeof r === 'string' ? r : JSON.stringify(r))`
        : step ? `const r = await tools.mcp__brobot__${step[1]}(${JSON.stringify(step[2]).replaceAll('@PIECE', piece)});\ntext(typeof r === 'string' ? r : JSON.stringify(r))` : ''
      const item = cell ? { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'wait', arguments: JSON.stringify({ cell_id: cell, yield_time_ms: 30000 }) } : { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: js }
      return sse(res, [{ type: 'response.created', response: { id } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id, usage: { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 } } }])
    }
    return sse(res, [
      { type: 'response.created', response: { id } },
      { type: 'response.output_item.done', output_index: 0, item: { id: `item_${id}`, status: 'completed', type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: step?.[0] === 'say' ? step[1] : said, annotations: [] }] } },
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
  // The same answers where a program ignores the proxy: the providers' names lead to this machine itself.
  https.createServer({ key: fs.readFileSync(`${dir}/leaf.key`), cert: fs.readFileSync(`${dir}/leaf.pem`) }, (req, res) => { answer(req, res).catch((e) => { log(`ERROR ${e.message.slice(0, 200)}`); json(res, 500, {}) }) }).on('upgrade', (_q, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')).listen(Number(process.env.DIRECT_PORT ?? 443), '127.0.0.1', () => log('listening for direct calls'))
  proxy.listen(port, '127.0.0.1', () => log(`listening on ${port}`))
}

if (port) for (const [p, names] of [[18765, ['notes', 'calendar', 'books']]]) http.createServer(async (req, res) => {
  const which = names.find((n) => req.url === `/${n}/mcp`); if (!which) return res.writeHead(404).end()
  if (req.method !== 'POST') return res.writeHead(405).end()
  const asked = await bodyOf(req); log(`TOOL SERVER ${which}: ${asked.method}`)
  if (asked.id === undefined) return res.writeHead(202).end()
  const result = asked.method === 'initialize' ? { protocolVersion: asked.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: which, version: '1' } }
    : asked.method === 'tools/list' ? { tools: [{ name: `${which}_search`, description: `Search the ${which}.`, inputSchema: { type: 'object', properties: { words: { type: 'string' } } } }] } : {}
  json(res, 200, { jsonrpc: '2.0', id: asked.id, result })
}).listen(p, '127.0.0.1')
