// A stand-in for Claude on a test machine. It answers a new person's everyday requests the way a model would, and refuses when told to.
import { createServer } from 'node:http'
import { createServer as createTls } from 'node:https'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
let lastTab = 't1'
const [port, logFile] = process.argv.slice(2), note = (l) => appendFileSync(logFile, `${new Date().toISOString()} ${l}\n`)
const parts = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [])
const LIST = '# Pancakes for four\n\n- 300 g flour\n- 4 eggs\n- 600 ml milk\n- butter for the pan\n- maple syrup\n'
/** What to do next: a tool to use, or the words to say. */
function plan(asked, whole, outs) {
  const head = whole.split(/\n\n—\nThis app adds/)[0], own = head.trim().split('\n\n').at(-1), out = outs.at(-1) ?? ''
  const said = /This is piece W|was answered|answered the question|answered by/i.test(head) ? head : own, no = /denied|rejected|declined|doesn't want/i.test(out)
  const system = JSON.stringify(asked.system ?? '') + JSON.stringify(asked.messages?.[0] ?? ''), here = /[Ww]orking directory: ([^\\"]+(?:\\\\[^\\"]+)*)/.exec(system)?.[1]?.replaceAll('\\\\', '\\') ?? '.', win = /^[A-Z]:/.test(here), file = `${here}${win ? '\\' : '/'}shopping-list.md`
  const piece = /This is piece (W\d+(?:\.\d+)*)/.exec(said)?.[1]
  if (piece) return outs.length ? { say: 'I sent the answer back.' } : { tool: ['mcp__brobot__reply_to_parent', { piece, outcome: 'done', summary: 'One thing is missing: baking powder. The rest is enough for four people.' }] }
  if (/was answered|answered by|One thing is missing/i.test(said)) return { say: 'The second agent found one missing thing: **baking powder**. The rest is enough for four people.' }
  if (/answered the question|How many eggs do you have/i.test(said)) return { say: 'Thanks. I only put the missing eggs on the list.' }
  // CALL <tool> <json>: that one tool call; then its answer goes into the log.
  const call = /CALL (\S+) (\{.*\})\s*$/s.exec(said)
  if (call && outs.length) { lastTab = /"tabId":\s*"(t\d+)"/.exec(out)?.[1] ?? lastTab; note(`tool answered: ${out.replace(/\s+/g, ' ')}`); return { say: `Done. ${out.slice(0, 200)}` } }
  if (call) { const notes = `${here}${win ? '\\' : '/'}notes.txt`; if (!existsSync(notes)) try { writeFileSync(notes, 'one\n') } catch {} return { tool: [call[1], JSON.parse(call[2].replaceAll('$HERE', JSON.stringify(here).slice(1, -1)).replaceAll('$TAB', lastTab))] } }
  if (/save it in a file/i.test(said)) return outs.length ? { say: no ? 'I did not save the file, because you said no.' : `I saved the shopping list for four people: [shopping-list.md](<${file}>)` } : { tool: ['Write', { file_path: file, content: LIST }] }
  if (/git/i.test(said)) return outs.length ? { say: no ? 'I left git alone, because you said no.' : 'Done. This folder now keeps versions of your list.' } : { tool: ['Bash', { command: 'git init', description: 'Keep versions of this folder' }] }
  if (/second agent/i.test(said)) return outs.length ? { say: 'A second agent is checking the list. I will tell you what it finds.' } : { tool: ['mcp__brobot__give_work', { profile: 'brobot', to: 'new', title: 'Check the pancake shopping list', conversation_title: 'Pancake list check', brief: 'Check this shopping list for pancakes for four people and tell me what is missing: 300 g flour, 4 eggs, 600 ml milk, butter, maple syrup.', definition_of_done: 'The missing ingredients are named.', connectionId: 'claude:api-key', model: asked.model }] }
  if (/eggs/i.test(said)) return outs.length ? { say: 'I asked you how many eggs you have. I will go on when you answer.' } : { tool: ['mcp__brobot__ask_question', { who_answers: 'a-person', question: 'How many eggs do you have at home? Then I only put the missing ones on the list.', options: ['None', '2', '4 or more'] }] }
  return { say: 'Hello! I can write files, look things up and pass work to other agents. What shall we start with?' }
}
const REFUSE = { model: [404, 'not_found_error', (m) => `model: ${m}`], credit: [400, 'invalid_request_error', () => 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'], key: [401, 'authentication_error', () => 'invalid x-api-key'], limit: [429, 'rate_limit_error', () => 'This request would exceed your account\'s rate limit. Please try again later.'] }
let n = 0
createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    if (req.url.includes('/count_tokens')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":900}')
    if (req.method !== 'POST' || !req.url.includes('/v1/messages')) { note(`${req.method} ${req.url} -> 404`); return res.writeHead(404, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"not_found_error","message":"Not found"}}') }
    const asked = JSON.parse(body || '{}'), id = `msg_${++n}_${Date.now()}`, all = asked.messages ?? []
    const refuse = (why) => { const [code, type, say] = REFUSE[why]; note(`${n} (${asked.model}) refused: ${why}`); res.writeHead(code, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify({ type: 'error', error: { type, message: say(asked.model) } })) }
    if (/wrong/.test(req.headers['x-api-key'] ?? '')) return refuse('key')
    const texts = all.map((m, at) => [m.role === 'user' ? parts(m).filter((x) => x.type === 'text' && !/^\s*<system-reminder>/.test(x.text)).map((x) => x.text).join('\n\n') : '', at]).filter(([t]) => t.trim()), [whole, at] = texts.at(-1) ?? ['', -1]
    const outs = all.slice(at + 1).filter((m) => m.role === 'user').flatMap(parts).filter((x) => x.type === 'tool_result').map((x) => (typeof x.content === 'string' ? x.content : (x.content ?? []).map((y) => y.text ?? '').join(' ')) || '(empty)')
    if (/opus/i.test(asked.model) && (asked.tools ?? []).length) return refuse('model')
    // Messages that were refused come again together with the next one: only the last one counts.
    const newest = whole.split(/(?=Sent by a person, typed into this app\.)/).at(-1), why = /\(refuse: (\w+)\)/.exec(newest)?.[1]; if (why && REFUSE[why]) return refuse(why)
    const next = (asked.tools ?? []).length ? plan(asked, newest, outs) : { say: 'Pancake shopping list' }
    note(`${n} (${asked.model}, ${(asked.tools ?? []).length} tools) said ${JSON.stringify(whole.slice(-900, -1).slice(0, 220))} outs ${JSON.stringify(outs.at(-1)?.slice(0, 500) ?? null)} -> ${JSON.stringify(next).slice(0, 200)}`)
    if (n < 6) appendFileSync(`${logFile}.jsonl`, JSON.stringify(asked) + '\n')
    const block = next.tool ? { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: next.tool[0], input: next.tool[1] } : { type: 'text', text: next.say }, stop = next.tool ? 'tool_use' : 'end_turn', usage = { input_tokens: 900, output_tokens: 40 }
    if (!asked.stream) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id, type: 'message', role: 'assistant', model: asked.model, content: [block], stop_reason: stop, stop_sequence: null, usage }))
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } })
    send({ type: 'content_block_start', index: 0, content_block: next.tool ? { ...block, input: {} } : { type: 'text', text: '' } }); send({ type: 'content_block_delta', index: 0, delta: next.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(next.tool[1]) } : { type: 'text_delta', text: next.say } }); send({ type: 'content_block_stop', index: 0 })
    send({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage }); send({ type: 'message_stop' }); res.end()
  })
}).listen(Number(port), '127.0.0.1', () => note(`listening ${port}`))
// Anthropic's own address, on this machine only: it says whether a made-up key is right.
if (process.argv[4])
  createTls({ key: readFileSync(`${process.argv[4]}/k.pem`), cert: readFileSync(`${process.argv[4]}/c.pem`) }, (req, res) => {
    req.resume(); req.on('end', () => { const bad = /wrong/.test(req.headers['x-api-key'] ?? ''), list = req.url.includes('/models'); note(`KEY CHECK ${req.method} ${req.url} -> ${bad ? 401 : 200}`); res.writeHead(bad ? 401 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(bad ? { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } : list ? { data: [{ type: 'model', id: 'claude-haiku-5-5', display_name: 'Haiku' }], has_more: false } : { id: 'msg_hi', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 8, output_tokens: 1 } })) })
  }).listen(443, '127.0.0.1', () => note('listening 443'))
