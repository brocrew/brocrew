// Made-up services for one throwaway machine: ElevenLabs, a model for Codex and for Claude Code, and the plugin list.
// usage: node standin.mjs models <dir> | node standin.mjs list <dir>
import { createServer } from 'node:http'
import { createServer as createTls } from 'node:https'
import { appendFileSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, join } from 'node:path'
const [what, dir] = process.argv.slice(2), out = process.env.OUT
const note = (l) => appendFileSync(join(out, 'standin.log'), `${new Date().toISOString()} ${l}\n`)
const tls = (name) => ({ key: readFileSync(join(dir, name, 'k.pem')), cert: readFileSync(join(dir, name, 'c.pem')) })
const read = (req, then) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => then(b)) }
const json = (res, code, v) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v))
if (what === 'list') {
  createTls(tls('list'), (req, res) => {
    const url = req.url.split('?')[0]; note(`LIST ${req.headers.host}${url}`)
    const file = url.endsWith('/plugins/catalogue-v2.json') ? join(dir, 'new-v2.json') : url.endsWith('/plugins/catalogue.json') ? join(dir, 'old-v1.json') : url.includes('/brocrew-plugin-elevenlabs/releases/download/') ? join(dir, 'release', basename(url)) : null
    if (!file) return res.writeHead(404).end()
    const bytes = readFileSync(file); res.writeHead(200, { 'content-length': bytes.length }).end(bytes)
  }).listen(443, '127.0.0.2', () => note('list listening'))
} else {
  // 128 kbit/s MP3 frames of silence, 26.1 ms each.
  const mp3 = (seconds) => Buffer.concat(Array.from({ length: Math.round(seconds / 0.026122) }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0xc4]), Buffer.alloc(413)])))
  createServer((req, res) => read(req, (body) => {
    note(`ELEVEN ${req.method} ${req.url} ${body}`)
    if (req.url.startsWith('/v2/voices')) return json(res, 200, { voices: [{ voice_id: 'v1', name: 'Birch', labels: {} }], has_more: false })
    if (req.url.startsWith('/v1/user/subscription')) return json(res, 200, { tier: 'free', character_count: 0, character_limit: 10000 })
    const text = JSON.parse(body || '{}').text ?? '', seconds = /^tone (\d+)/.exec(text)?.[1]
    res.writeHead(200, { 'content-type': 'audio/mpeg' }).end(seconds ? mp3(Number(seconds)) : randomBytes(48_000))
  })).listen(8777, '127.0.0.1', () => note('eleven listening'))

  const said = (t) => t.split('\n\n—\nThis app adds')[0].trim().split('\n\n').at(-1)
  const call = (t) => /^CALL (\w+) (\{.*\})$/s.exec(t)
  const label = (c) => JSON.parse(c[2]).text ?? c[1]
  let n = 0
  function codex(asked, res) {
    const items = asked.input ?? []
    const textOf = (i) => (Array.isArray(i.content) ? i.content : []).map((p) => p.text ?? '').join('').trim()
    const users = items.map((i, at) => [i.type === 'message' && i.role === 'user' ? textOf(i) : '', at]).filter(([t]) => t && !t.startsWith('<') && !t.startsWith('# AGENTS.md'))
    const [whole, at] = users.at(-1) ?? ['', -1], last = said(whole)
    const isOut = (i) => /tool_call_output|function_call_output/.test(i.type)
    const asText = (o) => (typeof o === 'string' ? o : Array.isArray(o) ? o.map((p) => p.text ?? '').join(' ') : JSON.stringify(o))
    const outs = items.slice(at + 1).filter(isOut).map((i) => asText(i.output))
    const id = `resp_${++n}_${Date.now()}`
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'response.created', response: { id } })
    const end = (item) => { send({ type: 'response.output_item.done', item }); send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } }); res.end() }
    const words = (text) => end({ type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text }] })
    if (/^REPORT/.test(last)) {
      const history = items.filter((i) => isOut(i) || (i.type === 'message' && /turn_aborted|interrupt|stopped/i.test(textOf(i)) && i.role !== 'developer')).map((i) => `${i.type}: ${isOut(i) ? asText(i.output) : textOf(i)}`)
      note(`REPORT codex [${last.slice(7)}] :: ${JSON.stringify(history.slice(-4)).slice(0, 2500)}`)
      return words('Reported.')
    }
    const c = call(last)
    if (!c) return words('Walk.')
    const running = /Script running with cell ID (\S+)/.exec(outs.at(-1) ?? '')
    if (running) return end({ type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'wait', arguments: JSON.stringify({ cell_id: running[1].trim(), yield_time_ms: 600000 }) })
    if (outs.length) { note(`ANSWER codex [${label(c)}] :: ${JSON.stringify(outs.at(-1))}`); return words(`Tool answer: ${outs.at(-1)}`) }
    const source = `// @exec: {"yield_time_ms": 600000}
const all = typeof ALL_TOOLS !== 'undefined' ? ALL_TOOLS.map((t) => t.name) : Object.keys(tools)
const name = all.find((n) => n.replaceAll('_', '-').includes('plugin-elevenlabs--${c[1].replaceAll('_', '-')}'))
if (!name) text('NO SUCH TOOL. I have: ' + all.filter((n) => n.includes('plugin')).join(' '))
else { const r = await tools[name](${c[2]}); text(typeof r === 'string' ? r : JSON.stringify(r)) }`
    note(`CALL codex [${label(c)}]`)
    end({ type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: source })
  }
  function claude(asked, res) {
    const all = asked.messages ?? [], parts = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [])
    const asText = (x) => (typeof x.content === 'string' ? x.content : (x.content ?? []).map((y) => y.text ?? '').join(' '))
    const users = all.map((m, at) => [m.role === 'user' ? parts(m).filter((x) => x.type === 'text' && !/^\s*(<|\[Request interrupted)/.test(x.text)).map((x) => x.text).join('\n\n').trim() : '', at]).filter(([t]) => t)
    const [whole, at] = users.at(-1) ?? ['', -1], last = said(whole)
    const outs = all.slice(at + 1).flatMap(parts).filter((x) => x.type === 'tool_result').map(asText)
    let next = { say: 'Walk.' }
    const c = call(last)
    if ((asked.tools ?? []).length && /^REPORT/.test(last)) {
      const history = all.filter((m) => m.role === 'user').flatMap(parts).filter((x) => x.type === 'tool_result' || /Request interrupted/.test(x.text ?? '')).map((x) => (x.type === 'text' ? `text: ${x.text}` : `tool_result${x.is_error ? ' (error)' : ''}: ${asText(x)}`))
      note(`REPORT claude [${last.slice(7)}] :: ${JSON.stringify(history.slice(-4)).slice(0, 2500)}`)
      next = { say: 'Reported.' }
    } else if ((asked.tools ?? []).length && c) {
      if (outs.length) { note(`ANSWER claude [${label(c)}] :: ${JSON.stringify(outs.at(-1))}`); next = { say: `Tool answer: ${outs.at(-1)}` } }
      else { note(`CALL claude [${label(c)}]`); next = { tool: [`mcp__plugin-elevenlabs__${c[1]}`, JSON.parse(c[2])] } }
    }
    const id = `msg_${++n}_${Date.now()}`
    const block = next.tool ? { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: next.tool[0], input: next.tool[1] } : { type: 'text', text: next.say }, stop = next.tool ? 'tool_use' : 'end_turn', usage = { input_tokens: 900, output_tokens: 40 }
    if (!asked.stream) return json(res, 200, { id, type: 'message', role: 'assistant', model: asked.model, content: [block], stop_reason: stop, stop_sequence: null, usage })
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } })
    send({ type: 'content_block_start', index: 0, content_block: next.tool ? { ...block, input: {} } : { type: 'text', text: '' } }); send({ type: 'content_block_delta', index: 0, delta: next.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(next.tool[1]) } : { type: 'text_delta', text: next.say } }); send({ type: 'content_block_stop', index: 0 })
    send({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage }); send({ type: 'message_stop' }); res.end()
  }
  const model = (req, res) => read(req, (body) => {
    if (req.url.includes('/count_tokens')) return json(res, 200, { input_tokens: 900 })
    if (req.method === 'POST' && req.url.includes('/v1/messages')) return claude(JSON.parse(body), res)
    if (req.method === 'POST' && req.url.endsWith('/responses')) return codex(JSON.parse(body), res)
    note(`MODEL ${req.method} ${req.url} -> 404`); json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Not found' } })
  })
  createServer(model).listen(8765, '127.0.0.1', () => note('models listening'))
  // Anthropic's own address, on this machine only: the app checks a made-up key there.
  createTls(tls('anthropic'), (req, res) => read(req, () => { note(`KEY CHECK ${req.url}`); json(res, 200, req.url.includes('/models') ? { data: [{ type: 'model', id: 'claude-haiku-5-5', display_name: 'Haiku' }], has_more: false } : { id: 'msg_hi', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 8, output_tokens: 1 } }) })).listen(443, '127.0.0.1', () => note('key check listening'))
}
