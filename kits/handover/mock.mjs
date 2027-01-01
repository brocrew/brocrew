// A stand-in model for Codex (/v1/responses) and Claude Code (/v1/messages) on a throwaway machine: a test aid, not product code.
// A person's message, or a brief, may hold a script: DO[[run <command> ;; out <command, asked for outside Codex's sandbox> ;; call <brobot tool> <json> ;; wait <seconds> ;; say <words>]]
// Each step is one request; @PIECE in a call becomes the piece that message names. Without a script it says what it was sent.
// usage: node mock.mjs <port> <log file>
import { createServer } from 'node:http'
import { appendFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const [port, logFile] = process.argv.slice(2)
let turns = 0
const note = (line) => appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`)
// What BroCrew adds below the words, and what it lists above them, names other conversations by their titles: only the last script counts.
const own_ = (text) => text.split('\n\n—\nThis app adds')[0].trim(), scriptIn = (text) => [...own_(text).matchAll(/DO\[\[(.*?)\]\]/gs)].at(-1)
const short = (text) => (scriptIn(text)?.[0] ?? own_(text)).slice(0, 160)
/** The steps of the last message, and the one to do now, given how many of its tool calls were answered. */
function stepOf(last, done, each = false) {
  const outside = own_(last).replace(/DO\[\[.*?\]\]/gs, ''), coded = [...outside.matchAll(/DO64\(([A-Za-z0-9+/=]+)\)/g)].at(-1)?.[1], script = coded ? Buffer.from(coded, 'base64').toString() : scriptIn(last)?.[1]
  if (script === undefined) return null
  const piece = [...last.matchAll(/(?:piece|This is piece|piece:?) (W\d[\d.]*\d)/g)].at(-1)?.[1] ?? 'none'
  const steps = script.split(';;').map((one) => one.trim().replaceAll('@PIECE', piece))
  let calls = 0, waits = 0
  for (const one of steps) {
    if (/^wait /.test(one)) { if (calls === done) waits += Number(one.slice(5)); continue }
    if (/^(run|out|call|tell|slow|back) /.test(one)) { if (calls === done) return { waits, one }; calls += each && /^slow /.test(one) ? one.trim().split(' ').length - 1 : 1; continue }
    if (calls === done) return { waits, one }
  }
  return { waits, one: 'say All steps are done.' }
}
const recall = (mine, calls) => `I still know. You asked, latest last: ${mine.slice(-3).map((m) => `"${short(m)}"`).join(' | ')}. My last calls: ${calls.slice(-2).map(([did, came]) => `${did.slice(0, 160)} -> ${String(came ?? 'no result').slice(0, 160)}`).join(' | ') || 'none'}.`
const receipt = (provider, id, latest, stage, response = '') => {
  // The mark in the person's own words or the brief. Other conversations are listed below them by title, marks and all: those are only noted.
  const marks = (text) => [...String(text ?? '').matchAll(/\bWalk ([a-z0-9-]+) DO64\(|\[case:([a-z0-9-]+)\]/gi)].map((one) => one[1] ?? one[2])
  const marker = marks(own_(latest ?? '')).at(-1), listed = marks(latest).filter((one) => one !== marker)
  if (marker) note('WALK_RECEIPT ' + JSON.stringify({
    provider, id, marker, listed, stage, response,
    server: process.env.WALK_SERVER, at: Date.now(),
  }))
}
/** The messages that came in since the last answer, where more than one did: they went in together, so all their steps are done and every answer is said at the end. */
const together = (texts) => {
  const all = texts.flatMap((text) => [...own_(text).matchAll(/^Walk ([a-z0-9-]+) DO64\(([A-Za-z0-9+/=]+)\)/gm)].map((one) => ({ mark: one[1], steps: Buffer.from(one[2], 'base64').toString().split(';;').map((step) => step.trim()) }))), each = all.filter((one, i) => all.findIndex((two) => two.mark === one.mark) === i)
  if (each.length < 2) return null
  const steps = each.flatMap((one) => one.steps), says = steps.filter((one) => /^say /.test(one)).map((one) => one.slice(4))
  return { marks: each.map((one) => one.mark), text: `DO64(${Buffer.from([...steps.filter((one) => !/^say /.test(one)), `say ${says.join(' ')}`].join(' ;; ')).toString('base64')})` }
}
const beside = (all, at, own, passes) => { const found = []; for (let i = at; i >= 0 && (own(all[i]) || passes(all[i])); i--) if (own(all[i])) found.unshift(all[i]); return found }
const hold = async (res, seconds, n) => { if (!seconds) return true; note(`turn ${n}: holding ${seconds} s`); await new Promise((r) => setTimeout(r, seconds * 1000)); if (res.destroyed) { note(`turn ${n}: the caller left before the answer`); return false } return true }
const plain = (mine, results) => `I see ${mine.length} messages from you, the last: "${short(mine.at(-1) ?? '')}". ${results.length ? `The last tool said: ${results.at(-1).slice(0, 600)}` : ''}`

const long = (kb, mark) => `${mark}-begin ${'long words '.repeat(Math.round((kb * 1024) / 11))}${mark}-over`
async function claude(req, res, body) {
  const asked = JSON.parse(body || '{}')
  if (req.url.includes('/count_tokens')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}')
  const parts = (asked.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).map((part) => ({ role: m.role, ...part })))
  const own = (p) => p.role === 'user' && p.type === 'text' && p.text.trim() !== '' && !p.text.trim().startsWith('<')
  const mine = parts.filter(own).map((p) => p.text), at = parts.findLastIndex(own)
  const said = (p) => (typeof p.content === 'string' ? p.content : (p.content ?? []).map((one) => one.text ?? '').join(' '))
  const results = parts.slice(at + 1).filter((p) => p.type === 'tool_result').map(said), n = ++turns, tools = asked.tools ?? []
  const joined = tools.length > 0 && asked.stream ? together(beside(parts, at, own, (p) => p.role === 'user' && p.type === 'text' && p.text.trim().startsWith('<')).map((p) => p.text)) : null
  const step = tools.length > 0 && asked.stream ? stepOf(joined?.text ?? mine.at(-1) ?? '', results.length, true) : null
  const say = (stage, words) => joined ? joined.marks.forEach((mark) => receipt('claude', n, `Walk ${mark} DO64(`, stage, words)) : receipt('claude', n, mine.at(-1), stage, words)
  note(`claude turn ${n} (${asked.model}, ${tools.length} tools): ${mine.length} messages, last "${short(mine.at(-1) ?? '')}", ${results.length} answered${results.length ? `: ${results.at(-1).slice(0, 500).replace(/\s+/g, ' ')}` : ''} -> ${step?.one.slice(0, 200) ?? 'an answer'}`)
  const model = asked.model ?? 'stand-in', id = `msg_${n}_${Date.now()}`, usage = { input_tokens: 10, output_tokens: 10 }
  let before = null, more = [], content = { type: 'text', text: `Answer ${n}. ${plain(mine, results)}` }
  if (step) {
    const [, verb, rest] = /^(\w+) ?(.*)$/s.exec(step.one)
    if (verb === 'slow') { const calls = rest.trim().split(' ').map((one) => one.split(':')).map(([seconds, id]) => ({ seconds: Number(seconds), id })); content = { type: 'tool_use', name: 'mcp__slow__wait', input: calls[0] }; more = calls.slice(1).map((input) => ({ type: 'tool_use', name: 'mcp__slow__wait', input })) }
    else if (verb === 'tell') { const [, kb, mark, command] = /^(\d+) (\S+) (.*)$/s.exec(rest); before = long(Number(kb), mark); content = { type: 'tool_use', name: 'Bash', input: { command, description: 'A made-up step' } } }
    else if (verb === 'read') content = { type: 'tool_use', name: 'Read', input: { file_path: rest } }
    else if (verb === 'back') content = { type: 'tool_use', name: 'Bash', input: { command: rest, description: 'A made-up step', run_in_background: true } }
    else if (verb === 'run' || verb === 'out') content = { type: 'tool_use', name: 'Bash', input: { command: rest, description: 'A made-up step', ...(/sleep/.test(rest) ? { timeout: 600000 } : {}) } }
    else if (verb === 'call') { const [, name, json] = /^(\w+) (.*)$/s.exec(rest); content = { type: 'tool_use', name: `mcp__brobot__${name}`, input: JSON.parse(json) }; if (!tools.some((t) => t.name === content.name)) note(`turn ${n}: ${content.name} is not among the tools: ${tools.map((t) => t.name).join(',').slice(0, 600)}`) }
    else if (verb === 'recall') content = { type: 'text', text: `Answer ${n}. ${recall(mine, parts.filter((p) => p.type === 'tool_use').map((p) => [JSON.stringify(p.input), parts.filter((r) => r.type === 'tool_result' && r.tool_use_id === p.id).map(said)[0]]))}` }
    else content = { type: 'text', text: `Answer ${n}. ${rest}${results.length ? `\n\nThe last tool said: ${results.at(-1).slice(0, 600)}` : ''}` }
  }
  if (!asked.stream) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id, type: 'message', role: 'assistant', model, content: [content], stop_reason: 'end_turn', stop_sequence: null, usage }))
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage } })
  say('started')
  if (!(await hold(res, step?.waits, n))) {
    say('caller-left')
    return
  }
  const call = content.type === 'tool_use'
  let block = 0
  if (before !== null) { send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: before } }); send({ type: 'content_block_stop', index: 0 }); block = 1 }
  send({ type: 'content_block_start', index: block, content_block: call ? { type: 'tool_use', id: `toolu_${id}`, name: content.name, input: {} } : { type: 'text', text: '' } })
  send({ type: 'content_block_delta', index: block, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(content.input) } : { type: 'text_delta', text: content.text } })
  send({ type: 'content_block_stop', index: block }); more.forEach((one, i) => { const index = block + 1 + i; send({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: `toolu_${id}_${index}`, name: one.name, input: {} } }); send({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(one.input) } }); send({ type: 'content_block_stop', index }) }); send({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } }); send({ type: 'message_stop' }); res.end()
  say(call ? 'tool' : 'answer', call ? '' : content.text)
  note(`claude turn ${n}: answered`)
}

async function codex(req, res, body) {
  const asked = JSON.parse(body), input = asked.input ?? [], textOf = (item) => (Array.isArray(item.content) ? item.content : []).map((part) => part.text ?? '').join('').trim()
  const own = (item) => item.type === 'message' && item.role === 'user' && textOf(item) !== '' && !/^(<|# AGENTS\.md)/.test(textOf(item))
  const mine = input.filter(own).map(textOf), at = input.findLastIndex(own)
  const results = input.slice(at + 1).filter((i) => /_call_output$/.test(i.type)).map((i) => (typeof i.output === 'string' ? i.output : JSON.stringify(i.output))), n = ++turns
  const cell = /^(?:\[\{"type":"input_text","text":")?Script running with cell ID (\S+?)(?:\s|\\n)/.exec(results.at(-1) ?? '')?.[1]
  const joined = together(beside(input, at, own, (item) => item.type === 'message' && item.role !== 'assistant' && !/turn_aborted/.test(textOf(item))).map(textOf))
  const say = (stage, words) => joined ? joined.marks.forEach((mark) => receipt('codex', n, `Walk ${mark} DO64(`, stage, words)) : receipt('codex', n, mine.at(-1), stage, words)
  const step = stepOf(joined?.text ?? mine.at(-1) ?? '', results.filter((one) => !/Script running with cell ID/.test(one.slice(0, 80))).length)
  note(`codex turn ${n} (${asked.model}): ${mine.length} messages, last "${short(mine.at(-1) ?? '')}", ${results.length} answered${results.length ? `: ${results.at(-1).slice(0, 500).replace(/\s+/g, ' ')}` : ''} -> ${step?.one.slice(0, 200) ?? 'an answer'}`)
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`), id = `resp_${n}_${Date.now()}`
  res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'response.created', response: { id } })
  say('started')
  if (!(await hold(res, step?.waits, n))) {
    say('caller-left')
    return
  }
  let item = { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text: `Answer ${n}. ${plain(mine, results)}` }] }
  if (cell) item = { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'wait', arguments: JSON.stringify({ cell_id: cell, yield_time_ms: 30000 }) } // a long command: the real model waits for it too
  else if (step) {
    const [, verb, rest] = /^(\w+) ?(.*)$/s.exec(step.one), own = (input) => ({ type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input })
    if (verb === 'slow') item = own(`const all = await Promise.all([${rest.trim().split(' ').map((one) => one.split(':')).map(([seconds, id]) => `tools.mcp__slow__wait({ seconds: ${Number(seconds)}, id: '${id}' })`).join(', ')}]);\ntext(JSON.stringify(all))`)
    else if (verb === 'tell') { const [, kb, mark, command] = /^(\d+) (\S+) (.*)$/s.exec(rest); send({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text: long(Number(kb), mark) }] } }); item = own(`const r = await tools.exec_command({ cmd: ${JSON.stringify(command)} });\ntext(typeof r === 'string' ? r : r.output)`) }
    else if (verb === 'back') item = own(`const r = await tools.exec_command({ cmd: ${JSON.stringify(rest)}, yield_time_ms: 1500 });\ntext(typeof r === 'string' ? r : JSON.stringify(r))`)
    else if (verb === 'run' || verb === 'out') item = own(`let r = await tools.exec_command({ cmd: ${JSON.stringify(rest)}${verb === 'out' ? ", sandbox_permissions: 'require_escalated', justification: 'May I step out of the sandbox?'" : ''} });\nlet out = '';\nfor (;;) { const o = typeof r === 'string' ? { output: r } : r; out += o.output ?? ''; if (o.session_id === undefined || o.session_id === null) break; r = await tools.write_stdin({ session_id: o.session_id, chars: '', yield_time_ms: 5000 }) }\ntext(out || 'no output')`)
    else if (verb === 'call') { const [, name, json] = /^(\w+) (.*)$/s.exec(rest); item = own(`const r = await tools.mcp__brobot__${name}(${json});\ntext(typeof r === 'string' ? r : JSON.stringify(r))`) }
    else if (verb === 'recall') item.content[0].text = `Answer ${n}. ${recall(mine, input.filter((i) => /_call$/.test(i.type)).map((i) => [/cmd: ("[^"]*")/.exec(i.input ?? '')?.[1] ?? String(i.input ?? i.arguments), input.filter((o) => o.call_id === i.call_id && /_output$/.test(o.type)).map((o) => (typeof o.output === 'string' ? o.output : JSON.stringify(o.output)))[0]]))}`
    else item.content[0].text = `Answer ${n}. ${rest}${results.length ? `\n\nThe last tool said: ${results.at(-1).slice(0, 600)}` : ''}`
  }
  send({ type: 'response.output_item.done', item }); send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } }); res.end()
  say(item.type === 'message' ? 'answer' : 'tool', item.content?.[0]?.text ?? '')
  note(`codex turn ${n}: answered`)
}
/** Only where a made-up sign-in is in use: a sign-in with another number than the one that holds now has run out. */
const refusal = (req, provider) => {
  let holds; try { holds = readFileSync(`/var/lib/walk/valid-${provider}`, 'utf8').trim() } catch { return null }
  const sent = String(req.headers.authorization ?? ''), number = provider === 'claude' ? /made-up-walk-(\d+)-/.exec(sent)?.[1] : (() => { try { return String(JSON.parse(Buffer.from(sent.split('.')[1], 'base64url')).made_up_gen) } catch { return undefined } })()
  if (number === holds) return null
  return { why: `${provider} sign-in ${number ?? 'none'}, ${holds} holds`, says: provider === 'claude' ? { type: 'error', error: { type: 'authentication_error', message: 'OAuth token has expired. Please obtain a new token or refresh your existing token.' } } : { error: { message: 'Your authentication token has been invalidated. Please try signing in again.', type: 'invalid_request_error', code: 'token_invalidated' } } }
}
createServer((req, res) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
  // With an account, Codex packs what it sends.
  const bytes = Buffer.concat(chunks), body = (req.headers['content-encoding'] === 'zstd' ? execFileSync('zstd', ['-d', '-c'], { input: bytes, maxBuffer: 1 << 28 }) : bytes).toString()
  const does = req.method === 'POST' && (req.url.includes('/v1/messages') ? claude : req.url.endsWith('/responses') ? codex : null)
  if (!does) { note(`${req.method} ${req.url} -> 404`); return void res.writeHead(404).end() }
  const refused = refusal(req, does === claude ? 'claude' : 'codex')
  if (refused) { const text = /Walk ([a-z0-9-]+) DO64/g, marks = [...body.matchAll(text)].map((one) => one[1]); note(`REFUSED ${refused.why}, last mark ${marks.at(-1) ?? 'none'}`); return void res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify(refused.says)) }
  does(req, res, body).catch((e) => { note(`FAILED ${e.stack}`.replace(/\s+/g, ' ')); res.destroy() })
}) }).listen(Number(port), '127.0.0.1', () => note(`listening on ${port}`))
