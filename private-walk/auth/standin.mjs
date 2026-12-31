// A stand-in for Anthropic's service on this throwaway machine. Every login, account and answer is made up.
// usage: node standin.mjs <folder with leaf.key, leaf.pem> <proxy port>
// Files in the folder steer it: `ended` holds the newest login it refuses, `hold` the tags whose
// request waits before it is looked at ("CARRY": the one that goes on with a cut turn).
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'

const [dir, port] = [process.argv[2], Number(process.argv[3])]
const HOSTS = new Set(['api.anthropic.com', 'platform.claude.com', 'console.anthropic.com'])
const read = (name, or) => { try { return fs.readFileSync(`${dir}/${name}`, 'utf8').trim() } catch { return or } }
const log = (line) => fs.appendFileSync(`${dir}/standin.log`, `${new Date().toISOString()} ${line}\n`)
const genOf = (value) => Number(/^sk-ant-oat01-made-up-walk-(\d+)-not-real$/.exec(value ?? '')?.[1] ?? 0)
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const CUT = 'Your turn was cut off at ', RESTARTED = 'The app restarted at '
async function bodyOf(req) {
  const chunks = []
  for await (const one of req) chunks.push(one)
  let bytes = Buffer.concat(chunks)
  if (req.headers['content-encoding'] === 'gzip') bytes = zlib.gunzipSync(bytes)
  if (req.headers['content-encoding'] === 'zstd') bytes = zlib.zstdDecompressSync(bytes)
  const text = bytes.toString('utf8')
  try { return JSON.parse(text) } catch { return Object.fromEntries(new URLSearchParams(text)) }
}
/** A renewal token works once, as the real ones do. */
const used = new Set()
let n = 0
async function answer(req, res) {
  const host = (req.headers.host ?? '').split(':')[0], url = new URL(req.url, `https://${host}`)
  const gen = genOf(req.headers.authorization?.replace(/^Bearer /, ''))
  const body = req.method === 'POST' ? await bodyOf(req) : {}
  if (req.method === 'POST' && /\/oauth\/token$/.test(url.pathname)) {
    const from = Number(/^sk-ant-ort01-made-up-walk-(\d+)-not-real$/.exec(body.refresh_token ?? '')?.[1] ?? 0)
    const good = from > 0 && !used.has(from)
    log(`RENEWAL from=${from} ${good ? 'given' : 'REFUSED'}`)
    if (!good) return json(res, 400, { error: 'invalid_grant' })
    used.add(from)
    const next = from + 1
    return json(res, 200, { token_type: 'Bearer', access_token: `sk-ant-oat01-made-up-walk-${next}-not-real`, refresh_token: `sk-ant-ort01-made-up-walk-${next}-not-real`, expires_in: 28800, scope: body.scope })
  }
  if (url.pathname === '/v1/messages/count_tokens') return json(res, 200, { input_tokens: 1 })
  if (url.pathname === '/v1/messages') {
    const all = body.messages ?? [], textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join('\n'))
    const newest = all.slice(all.findLastIndex((m) => m.role === 'assistant') + 1).filter((m) => m.role === 'user').map(textOf).join('\n')
    const whole = all.filter((m) => m.role === 'user').map(textOf).join('\n')
    const shownTools = body.tools ?? []
    const ask = /^\s*CALL (write_for_person) (\{.*\})$/m
    const call = all.filter((entry) => entry.role === 'user').map(textOf).map((text) => ask.exec(text)).findLast(Boolean)
    const toolName = call ? 'mcp__brobot__' + call[1] : null
    const available = (name) => shownTools.some((item) => item.name === name)
    const alreadyCalled = all.some((entry) => entry.role === 'assistant' &&
      (entry.content ?? []).some?.((item) => item.type === 'tool_use' && item.name === toolName &&
        JSON.stringify(item.input) === call?.[2]))
    const tag = (whole.match(/TAG-\d+/g) ?? ['no-tag']).sort().at(-1), real = shownTools.length > 0
    const carries = newest.includes(CUT), kind = carries ? 'CARRY' : newest.includes(RESTARTED) ? 'RESTART' : 'ORDINARY'
    if (real) {
      log(`ASKED ${kind} ${tag} login=${gen} cut-notices=${whole.split(CUT).length - 1} times-in-history=${whole.split(tag).length - 1} new=${[...new Set(newest.match(/TAG-\d+/g) ?? [])].join('+')}`)
      const holds = () => {
        const h = read('hold', '').split(/\s+/)
        const target = !call && read('hold-target', '') === tag
        return target || h.includes(tag) || (carries && h.includes('CARRY'))
      }
      if (holds()) { log(`HELD ${kind} ${tag}`); while (holds() && !res.destroyed) await pause(100); log(`${res.destroyed ? 'LEFT' : 'RELEASED'} ${kind} ${tag}`); if (res.destroyed) return }
    }
    if (gen === 0 || gen <= Number(read('ended', '0'))) {
      log(`REFUSED login=${gen} ${real ? `${kind} ${tag}` : 'side request'}`)
      return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'OAuth token has expired. Please obtain a new token or refresh your existing token.' } })
    }
    const route = toolName && !alreadyCalled && (
      available(toolName) ? { name: toolName, input: JSON.parse(call[2]) } :
        available('ToolSearch') && !all.some((entry) => JSON.stringify(entry).includes('select:' + toolName))
          ? { name: 'ToolSearch', input: { query: 'select:' + toolName, max_results: 3 } } : null)
    const receipt = newest.includes('has answered what you passed on.') || newest.includes('is done with what you passed on.')
    const said = receipt ? `The handover is complete for ${tag}.` :
      carries ? `I carried on with ${tag} as login ${gen}.` : `Done with ${tag} as login ${gen}.`
    if (route) log(`CALL ${route.name} ${tag}`)
    if (receipt && real) log(`RECEIPT ${tag}`)
    if (real) log(`ANSWERED ${kind} ${tag} login=${gen}`)
    const base = { id: `msg_${++n}`, type: 'message', role: 'assistant', model: body.model, stop_sequence: null }
    if (!body.stream) return json(res, 200, { ...base, content: [{ type: 'text', text: said }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 5 } })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const one of [
      { type: 'message_start', message: { ...base, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: route
        ? { type: 'tool_use', id: `toolu_fixture_${n}`, name: route.name, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: route
        ? { type: 'input_json_delta', partial_json: JSON.stringify(route.input) } : { type: 'text_delta', text: said } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
      { type: 'message_stop' },
    ]) res.write(`event: ${one.type}\ndata: ${JSON.stringify(one)}\n\n`)
    return res.end()
  }
  if (url.pathname.startsWith('/v1/models')) return json(res, 200, { data: [], has_more: false, first_id: null, last_id: null })
  return json(res, 200, {})
}
const tls = { key: fs.readFileSync(`${dir}/leaf.key`), cert: fs.readFileSync(`${dir}/leaf.pem`) }
const serve = () => https.createServer(tls, (req, res) => { answer(req, res).catch((e) => { log(`ERROR ${e.message.slice(0, 160)}`); if (!res.headersSent) json(res, 500, {}) }) }).on('upgrade', (_q, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'))
const inner = serve()
await new Promise((done) => inner.listen(0, '127.0.0.1', done))
http.createServer((_req, res) => res.writeHead(403).end()).on('connect', (req, socket, head) => {
  socket.on('error', () => {})
  if (!HOSTS.has(req.url.split(':')[0])) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  const up = net.connect(inner.address().port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(socket); socket.pipe(up) })
  up.on('error', () => socket.destroy()); socket.on('close', () => up.destroy())
}).listen(port, '127.0.0.1', () => log(`listening on ${port}`))
// The same answers where a program ignores the proxy: the service's names lead to this machine itself.
serve().listen(443, '127.0.0.1', () => log('listening for direct calls'))
