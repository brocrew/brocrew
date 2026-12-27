// A stand-in model for the real Claude Code and Codex on a throwaway runner: a test aid, not product code.
// It answers each turn with the person messages it was sent, and logs the folder the program was told.
// "CALL <brobot tool> <json>" calls that BroCrew tool; "THROWAWAY <name>" writes a file in the temp
// folder BroCrew's own words name. usage: node standin.mjs <port> <log file>
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const [port, file] = process.argv.slice(2)
const win = process.platform === 'win32'
const note = (kind, fact) => appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), kind, ...fact })}\n`)
let n = 0
const personSaid = (text) => text.split('\n\n—\nThis app adds')[0].trim().split('\n\n').at(-1)
const facts = (body) => {
  const all = body.replaceAll('\\\\', '\\').replaceAll('\\n', '\n')
  const last = (re) => [...all.matchAll(re)].at(-1)?.[1] ?? null
  return {
    cwd: last(/Your working directory is `([^`]+)`/g),
    temp: last(/Put throwaway files in `([^`]+)`/g),
    line: last(/(- Put throwaway files in `[^`]+`[^\n]*)/g),
    older: last(/conversations' folders are in `([^`]+)`/g),
    scratch: last(/((?:[A-Za-z]:\\|\/)[^`\n"]*?[\\/]scratchpad)\b/g),
  }
}
/** What to do about the newest person message: a call, or words. */
const plan = (said, told, done = 0) => {
  // "CALLS [[tool, args], …] SAY words": one call after another, then the words.
  const calls = /^CALLS (\[.*\]) SAY (.*)$/s.exec(said)
  if (calls) { const next = JSON.parse(calls[1])[done]; return next ? { tool: next[0], args: next[1] } : { say: calls[2] } }
  if (done > 0) return null
  const call = /^CALL (\w+) (\{.*\})$/s.exec(said)
  if (call) return { tool: call[1], args: JSON.parse(call[2]) }
  const away = /^THROWAWAY (\S+)$/.exec(said)
  if (away && told.temp) return { write: join(told.temp, away[1], 'note.txt') }
  const read = /^READ (.+)$/.exec(said)
  if (read) return { read: read[1] }
  const write = /^WRITE (.+)$/.exec(said)
  if (write) return { write: write[1] }
  const run = /^RUN(!?) (.+)$/s.exec(said)
  if (run) return { run: run[2].replaceAll('{scratch}', told.scratch ?? 'NO-SCRATCH'), outside: run[1] === '!' }
  return null
}
createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    if (req.url.includes('count_tokens')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}')
    if (req.url.endsWith('/v1/models')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'made-up-model', context_length: 1000000 }] }))
    if (req.url.endsWith('/chat/completions')) {
      const b = JSON.parse(body)
      const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text ?? '').join('') : '')
      const at = b.messages.findLastIndex((m) => m.role === 'user')
      const said = personSaid(textOf(b.messages[at]?.content))
      const answers = b.messages.slice(at + 1).filter((m) => m.role === 'tool').map((m) => textOf(m.content))
      const names = (b.tools ?? []).map((t) => t.function.name)
      const told = facts(body)
      const todo = answers.length || names.length === 0 ? null : plan(said, told)
      const words = answers.length ? `Tool answer: ${JSON.stringify(answers.at(-1)).slice(0, 600)}` : 'Answer.'
      n += 1
      note('opencode', { words: [said], told, tools: names, todo, said: words })
      const chunk = (delta, end) => `data: ${JSON.stringify({ id: `c${n}`, object: 'chat.completion.chunk', model: b.model, choices: [{ index: 0, delta, finish_reason: end ?? null }], ...(end && { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) })}\n\n`
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (!todo) return void res.end(chunk({ role: 'assistant', content: words }) + chunk({}, 'stop') + 'data: [DONE]\n\n')
      const [name, args] = todo.read ? ['read', { path: todo.read }] : todo.write ? ['write', { path: todo.write, content: 'throwaway' }] : ['shell', { command: todo.run, description: 'A made-up step' }]
      return void res.end(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${n}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }) + chunk({}, 'tool_calls') + 'data: [DONE]\n\n')
    }
    const claude = req.method === 'POST' && req.url.includes('/v1/messages')
    if (!claude && !(req.method === 'POST' && req.url.endsWith('/responses'))) {
      note('other', { method: req.method, url: req.url })
      return void res.writeHead(404).end()
    }
    const asked = JSON.parse(body)
    const told = facts(body)
    n += 1
    const id = `standin_${n}_${Date.now()}`
    if (claude) {
      const mine = asked.messages.filter((m) => m.role === 'user')
      const parts = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content)
      const words = mine.map((m) => parts(m).filter((p) => p.type === 'text').map((p) => p.text.trim()).filter((t) => t && !t.startsWith('<'))).filter((t) => t.length).map((t) => personSaid(t.join('\n\n')))
      const result = parts(mine.at(-1) ?? { content: [] }).find((p) => p.type === 'tool_result')
      const tools = (asked.tools ?? []).map((t) => t.name)
      const from = mine.findLastIndex((m) => parts(m).some((p) => p.type === 'text' && p.text.trim() && !p.text.trim().startsWith('<')))
      const planned = tools.length === 0 ? null : plan(words.at(-1) ?? '', told, mine.slice(from).filter((m) => parts(m).some((p) => p.type === 'tool_result')).length)
      const todo = planned?.say === undefined ? planned : null
      const said = planned?.say !== undefined ? planned.say : result ? `Tool answer: ${JSON.stringify(result.content).slice(0, 1500)}` : `Answer. I see ${words.length}: ${words.map((w) => `"${w}"`).join(', ')}`
      note('claude', { words, told, tools: tools.length, todo, said: said.slice(0, 1800) })
      const block = todo
        ? { type: 'tool_use', id: `toolu_${n}`, name: todo.tool ? `mcp__brobot__${todo.tool}` : todo.read ? 'Read' : todo.run ? 'Bash' : 'Write', input: todo.args ?? (todo.read ? { file_path: todo.read } : todo.run ? { command: todo.run, description: 'A made-up step', timeout: 300000 } : { file_path: todo.write, content: 'throwaway' }) }
        : { type: 'text', text: said }
      const stop = todo ? 'tool_use' : 'end_turn'
      const usage = { input_tokens: 10, output_tokens: 10 }
      if (!asked.stream) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id, type: 'message', role: 'assistant', model: asked.model, content: [block], stop_reason: stop, stop_sequence: null, usage }))
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } })
      send({ type: 'content_block_start', index: 0, content_block: todo ? { ...block, input: {} } : { type: 'text', text: '' } })
      send({ type: 'content_block_delta', index: 0, delta: todo ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: said } })
      send({ type: 'content_block_stop', index: 0 })
      send({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage })
      send({ type: 'message_stop' })
      return void res.end()
    }
    const input = asked.input ?? []
    const textOf = (item) => (Array.isArray(item.content) ? item.content : []).map((p) => p.text ?? '').join('').trim()
    const words = input.filter((i) => i.type === 'message' && i.role === 'user').map(textOf).filter((t) => t && !t.startsWith('<') && !t.startsWith('# AGENTS.md')).map(personSaid)
    const last = input.at(-1)
    const answered = last?.type === 'custom_tool_call_output' || last?.type === 'function_call_output'
    const from = input.findLastIndex((i) => i.type === 'message' && i.role === 'user' && textOf(i) && !textOf(i).startsWith('<'))
    const planned = plan(words.at(-1) ?? '', told, input.slice(from).filter((i) => /_call_output$/.test(i.type)).length)
    const todo = planned?.say === undefined ? planned : null
    const said = planned?.say !== undefined ? planned.say : answered ? `Tool answer: ${JSON.stringify(last.output).slice(0, 1500)}` : `Answer. I see ${words.length}: ${words.map((w) => `"${w}"`).join(', ')}`
    note('codex', { words, told, tools: (asked.tools ?? []).map((t) => t.name ?? t.type), todo, said: said.slice(0, 1800) })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    send({ type: 'response.created', response: { id } })
    if (todo) {
      const folder = todo.write ? dirname(todo.write) : null
      const cmd = todo.run ?? (todo.read ? (win ? `Get-Content '${todo.read}'` : `cat '${todo.read}'`) : win ? `New-Item -ItemType Directory -Force '${folder}' | Out-Null; Set-Content '${todo.write}' throwaway` : `mkdir -p '${folder}' && echo throwaway > '${todo.write}'`)
      const source = todo.tool ? `const r = await tools.mcp__brobot__${todo.tool}(${JSON.stringify(todo.args)});\ntext(typeof r === 'string' ? r : JSON.stringify(r))` : `const r = await tools.exec_command(${JSON.stringify({ cmd, ...(todo.outside ? { sandbox_permissions: 'require_escalated', justification: 'A made-up step', prefix_rule: todo.run.split(' ') } : {}) })});\ntext(typeof r === 'string' ? r : JSON.stringify(r))`
      send({ type: 'response.output_item.done', item: { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: source } })
    } else send({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text: said }] } })
    send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
    res.end()
  })
}).listen(Number(port), '127.0.0.1', () => note('listening', { port }))
