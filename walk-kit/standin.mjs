// A stand-in for the model service on a throwaway runner: plain HTTP, made-up keys only.
// A key with "made-up-good" is accepted, any other is refused with 401. "TOOL:<name> <json>" lines in the
// first user message are called in order; "HOLDSEC <n>" in the newest one delays the answer.
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
const [port, logFile, certs] = process.argv.slice(2)
const SCRIPT = process.env.SCRIPT ? JSON.parse(fs.readFileSync(process.env.SCRIPT, 'utf8')) : []
const log = (l) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${l}\n`)
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const textOf = (m) => (Array.isArray(m?.content) ? m.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : String(m?.content ?? ''))
let n = 0
const update = (req, res) => {
  const dir = process.env.UPDATE_DIR, name = new URL(req.url, 'http://x').pathname.split('/').pop()
  log(`update ${req.method} ${name}`)
  const file = dir && fs.readdirSync(dir).find((f) => f.endsWith('.exe'))
  if (!file) return res.writeHead(404).end()
  if (name === 'latest.yml') {
    const data = fs.readFileSync(`${dir}/${file}`), sha = createHash('sha512').update(data).digest('base64'), v = /Setup-(.+)-x64/.exec(file)[1]
    return res.writeHead(200, { 'content-type': 'text/yaml' }).end(`version: ${v}\nfiles:\n  - url: ${file}\n    sha512: ${sha}\n    size: ${data.length}\npath: ${file}\nsha512: ${sha}\nreleaseDate: '2026-12-24T00:00:00.000Z'\n`)
  }
  if (name === file) { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(`${dir}/${file}`).size }); return fs.createReadStream(`${dir}/${file}`).pipe(res) }
  res.writeHead(404).end()
}
const answer = async (req, res) => {
  if (String(req.headers.host).startsWith('brocrew.app')) return update(req, res)
  const chunks = []; for await (const c of req) chunks.push(c)
  let body = {}; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
  const url = new URL(req.url, 'http://x')
  const key = String(req.headers['x-api-key'] ?? req.headers.authorization ?? '')
  log(`${req.method} ${url.pathname} key=${key.includes('made-up-good') ? 'good' : key ? 'bad' : 'none'}`)
  if (url.pathname.startsWith('/v1/') && !key.includes('made-up-good')) return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })
  // "REFUSE <status> <what>" in the newest message: answer as the service does when it refuses
  if (req.method === 'POST' && (url.pathname === '/v1/messages' || url.pathname.endsWith('/responses'))) {
    const newest = url.pathname === '/v1/messages' ? textOf((body.messages ?? []).filter((m) => m.role === 'user').at(-1)) : JSON.stringify((body.input ?? []).filter((i) => i.role === 'user').at(-1) ?? '')
    const refuse = /REFUSE (\d+) (\w+)/.exec(newest)
    if (refuse) {
      const [, status, what] = refuse
      const said = { rate: ['rate_limit_error', 'Number of requests has exceeded your rate limit.'], busy: ['overloaded_error', 'Overloaded'], credit: ['invalid_request_error', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'], key: ['authentication_error', 'invalid x-api-key'], full: ['invalid_request_error', 'prompt is too long: 214000 tokens > 200000 maximum'], usage: ['usage_limit_reached', 'You have hit your usage limit.'] }[what] ?? ['api_error', 'Internal server error']
      log(`refusing ${status} ${what}`)
      return res.writeHead(Number(status), { 'content-type': 'application/json', ...(what === 'busy' ? {} : { 'x-should-retry': 'false' }) }).end(JSON.stringify({ type: 'error', error: { type: said[0], message: said[1] } }))
    }
  }
  if (url.pathname === '/v1/models') return json(res, 200, { data: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001'].map((id) => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })), has_more: false })
  if (url.pathname === '/v1/messages/count_tokens') return json(res, 200, { input_tokens: 1 })
  if (req.method === 'POST' && url.pathname.endsWith('/responses')) {
    const said = (body.input ?? []).filter((i) => i.type === 'message' && i.role === 'user').map((i) => (i.content ?? []).map((c) => c.text ?? '').join('\n')).at(-1) ?? ''
    const marker = said.match(/WORDS-[a-z0-9-]+/)?.[0]
    if (marker) log('codex asked ' + marker)
    const part = /PARTSEC (\d+)/.exec(said)?.[1], rid = `resp_${++n}`, mid = `msg_${n}`
    const input = body.input ?? [], lastUser = input.map((i) => i.type === 'message' && i.role === 'user').lastIndexOf(true)
    const done = input.slice(lastUser + 1).filter((i) => /tool_call_output|function_call_output/.test(i.type))
    if (done.length) log(`cresult ${JSON.stringify(done.at(-1).output).slice(0, 600)}`)
    if (/CTOOL/.test(said) && !done.length) {
      const js = 'const t = ALL_TOOLS.find((x) => /list_browser_profiles/.test(x.name)); if (!t) { text("NOTOOL " + ALL_TOOLS.map((x) => x.name).join(" ")) } else { text("TOOL " + t.name); text(await tools[t.name]({})) }'
      log('ctool exec')
      res.writeHead(200, { 'content-type': 'text/event-stream' }); const o = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      o({ type: 'response.created', response: { id: rid } })
      o({ type: 'response.output_item.done', output_index: 0, item: { type: 'custom_tool_call', id: `ctc_${rid}`, call_id: `call_${rid}`, status: 'completed', name: 'exec', input: js } })
      o({ type: 'response.completed', response: { id: rid, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } })
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const out = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    const whole = part ? 'HALF-ONE: the harbour has three cranes. The first one lifts grain. HALF-TWO: end of answer.' : 'Stand-in answer: done.'
    const first = part ? whole.slice(0, whole.indexOf('grain')) : whole
    out({ type: 'response.created', response: { id: rid } })
    out({ type: 'response.output_item.added', output_index: 0, item: { type: 'message', role: 'assistant', id: mid, content: [] } })
    out({ type: 'response.output_text.delta', item_id: mid, output_index: 0, content_index: 0, delta: first })
    if (part) { log(`codex half sent, holding ${part}`); await new Promise((r) => setTimeout(r, Number(part) * 1000)); out({ type: 'response.output_text.delta', item_id: mid, output_index: 0, content_index: 0, delta: whole.slice(first.length) }) }
    out({ type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: mid, content: [{ type: 'output_text', text: whole }] } })
    out({ type: 'response.completed', response: { id: rid, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
    return res.end()
  }
  if (url.pathname !== '/v1/messages') return json(res, 200, {})
  const users = (body.messages ?? []).filter((m) => m.role === 'user')
  const hold = /HOLDSEC (\d+)/.exec(textOf(users.at(-1)))?.[1]
  if (hold && body.stream) { log(`holding ${hold}`); await new Promise((r) => setTimeout(r, Number(hold) * 1000)) }
  if (body.stream) log(`asked ${textOf(users.at(-1)).match(/WORDS-[a-z0-9-]+/g)?.join(' ') ?? '-'}`)
  const first = users.find((m) => /^TOOL:/m.test(textOf(m)))
  let calls = first ? [...textOf(first).matchAll(/^TOOL:(\S+) (\{.*\})\s*$/gm)] : []
  // a plain sentence a person would type can carry its own tool calls and last words, so pictures stay clean
  const plan = SCRIPT.find((p) => users.some((m) => textOf(m).includes(p.when)))
  if (plan?.calls && !calls.length) calls = plan.calls.map(([name, input]) => {
    const { afterSeconds, ...fields } = input
    const args = afterSeconds ? { ...fields, at: new Date(Date.now() + afterSeconds * 1000).toISOString() } : fields
    return [null, name, JSON.stringify(args)]
  })
  const results = (body.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content.filter((p) => p.type === 'tool_result') : []))
  const id = `msg_${++n}`, model = body.model
  const call = body.stream && results.length < calls.length ? calls[results.length] : null
  if (results.length) log(`result ${JSON.stringify(results.at(-1).content).slice(0, 300)}`)
  const reply = /REPLY ([\s\S]*?)(\nTOOL:|$)/.exec(textOf(users.at(-1)))?.[1]
  const said = plan?.says ?? reply ?? `Stand-in answer: ${textOf(users.at(-1)).split('\n').find((l) => /WORDS|quicksilver|Hello/.test(l))?.slice(0, 120) ?? 'done.'}`
  if (!body.stream) return json(res, 200, { id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: said }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
  if (call) {
    log(`call ${call[1]}`)
    send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${n}`, name: call[1], input: {} } })
    let input = call[2]
    if (call[1] === 'mcp__brobot__reply_to_parent' && input.includes('RECORDED_PICNIC_TASK')) {
      const task = /Took on (W\d+(?:\.\d+)+) under/.exec(JSON.stringify(results[0]?.content ?? ''))?.[1]
      if (!task) throw new Error('The app did not give the picnic work a task label.')
      input = input.replace('RECORDED_PICNIC_TASK', task)
    }
    send({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: input } })
  } else {
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    // "PARTSEC n": the first half of an answer, then nothing for n seconds, so half an answer is on screen
    const part = plan?.partSeconds ?? /PARTSEC (\d+)/.exec(textOf(users.at(-1)))?.[1]
    if (part) {
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: plan?.partSeconds ? 'I have started collecting the details. ' : 'HALF-ONE: the harbour has three cranes. The first one lifts ' } })
      log(`half sent, holding ${part}`); await new Promise((r) => setTimeout(r, Number(part) * 1000))
    }
    send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part && !plan?.partSeconds ? 'grain. HALF-TWO: end of answer.' : said } })
  }
  send({ type: 'content_block_stop', index: 0 })
  send({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
  send({ type: 'message_stop' }); res.end()
}
// the app and Claude Code reach it as their proxy: calls to the model services end here, everything else goes through
const MODEL_HOSTS = ['api.anthropic.com', 'platform.claude.com', 'api.openai.com', 'chatgpt.com', 'auth.openai.com', 'brocrew.app']
const inner = https.createServer({ key: fs.readFileSync(`${certs}/leaf.key`), cert: fs.readFileSync(`${certs}/leaf.pem`) }, (req, res) => answer(req, res).catch((e) => log(`error ${e.message}`)))
inner.listen(0, '127.0.0.1', () => {
  const proxy = http.createServer((req, res) => {
    if (fs.existsSync('certs/offline')) {
      log('offline denied HTTP ' + req.headers.host)
      res.writeHead(502).end()
      return
    }
    answer(req, res).catch((error) => log('proxy error ' + error.message))
  })
  proxy.on('connect', (req, socket, head) => {
    const [host, p] = req.url.split(':')
    if (fs.existsSync('certs/offline') && !MODEL_HOSTS.includes(host)) {
      log('offline denied CONNECT ' + host)
      socket.end('HTTP/1.1 502 Network unavailable\r\nConnection: close\r\n\r\n')
      return
    }
    const to = MODEL_HOSTS.includes(host) ? { host: '127.0.0.1', port: inner.address().port } : { host, port: Number(p) || 443 }
    const up = net.connect(to, () => { socket.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(socket); socket.pipe(up) })
    up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy())
  })
  proxy.listen(Number(port), '127.0.0.1', () => log('listening'))
})
