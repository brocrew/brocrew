// A stand-in model for Codex and Claude Code on a throwaway walk server: a test aid, not product code.
// Codex reaches it as OpenAI's Responses API (/v1/responses); Claude Code as Anthropic's Messages
// API (/v1/messages, streamed or not, and /v1/messages/count_tokens).
// It answers every turn with the person messages it was sent, so a walk can see what history arrived.
// A message containing "slow" is answered only after 120 s, so a turn can be cut mid-way.
// A message "CALL <brobot tool> <json args>" makes it call that BroCrew tool through Codex's exec
// tool; the turn then ends with the tool's answer quoted word for word.
// usage: node mock.mjs <port> <log file>
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'

const [port, logFile] = process.argv.slice(2)
let turns = 0
let toolsLogged = false
let pending
let waits
let said1 = false
const note = (line) => appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`)

const textOf = (item) =>
  (Array.isArray(item.content) ? item.content : [])
    .map((part) => part.text ?? '')
    .join('')
    .trim()

/** The person's words in a message: its text, without reminders, and before BroCrew's footer. */
const personSaid = (text) => text.split('\n\n—\nThis app adds')[0].trim().split('\n\n').at(-1)

/** Claude Code's Messages API: every turn answered with the person messages it was sent. */
async function answerClaude(req, res, body) {
  const asked = JSON.parse(body || '{}')
  if (req.url.includes('/count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }))
    return
  }
  const mine = (asked.messages ?? [])
    .filter((message) => message.role === 'user')
    .map((message) =>
      typeof message.content === 'string'
        ? [message.content]
        : (message.content ?? []).filter((part) => part.type === 'text').map((part) => part.text),
    )
    .map((parts) => parts.map((text) => text.trim()).filter((text) => text !== '' && !text.startsWith('<')))
    .filter((parts) => parts.length > 0)
    .map((parts) => personSaid(parts.join('\n\n')))
  turns += 1
  const n = turns
  const model = asked.model ?? 'stand-in'
  note(`claude turn ${n} (${model}, ${asked.stream ? 'streamed' : 'whole'}): ${mine.length} person messages: ${JSON.stringify(mine)}`)
  const last = mine.at(-1) ?? ''
  const id = `msg_standin_${n}_${Date.now()}`
  if (/slow/i.test(last) && asked.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`)
    note(`claude turn ${n}: holding 120 s`)
    await new Promise((done) => setTimeout(done, 120_000))
    if (res.destroyed) {
      note(`claude turn ${n}: the caller left before the answer`)
      return
    }
  }
  const text = `Answer ${n}. I see ${mine.length} messages from you: ${mine.map((m) => `"${m}"`).join(', ')}.`
  if (!asked.stream) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }),
    )
    note(`claude turn ${n}: answered`)
    return
  }
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  if (!res.headersSent) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
  }
  send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
  send({ type: 'content_block_stop', index: 0 })
  send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } })
  send({ type: 'message_stop' })
  res.end()
  note(`claude turn ${n}: answered`)
}

createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', async () => {
    if (req.method === 'POST' && req.url.includes('/v1/messages')) {
      await answerClaude(req, res, body)
      return
    }
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) {
      note(`${req.method} ${req.url} -> 404`)
      res.writeHead(404).end()
      return
    }
    const asked = JSON.parse(body)
    if (!toolsLogged) {
      toolsLogged = true
      appendFileSync(logFile + '.request.json', body)
      note(`keys: ${Object.keys(asked).join(',')}`)
      note(`tools: ${JSON.stringify((asked.tools ?? []).map((one) => `${one.type}:${one.name ?? one.namespace ?? '?'}${one.tools ? '[' + one.tools.map((x) => x.name).join(',') + ']' : ''}`))}`)
    }
    note(`input kinds: ${JSON.stringify((asked.input ?? []).slice(-4).map((item) => item.type + ':' + (item.role ?? item.name ?? '')))}`)
    const mine = (asked.input ?? [])
      .filter((item) => item.type === 'message' && item.role === 'user')
      .map(textOf)
      .filter((text) => text !== '' && !text.startsWith('<') && !text.startsWith('# AGENTS.md'))
      // BroCrew wraps the person's words: keep the last paragraph before its own footer.
      .map(personSaid)
    turns += 1
    const n = turns
    note(`turn ${n}: ${mine.length} person messages: ${JSON.stringify(mine)}`)
    const last_item = (asked.input ?? []).at(-1)
    if (last_item?.type === 'custom_tool_call_output' || last_item?.type === 'function_call_output') {
      const out = last_item.output
      const said = typeof out === 'string' ? out : JSON.stringify(out)
      // A call that takes over half a minute: Codex says it still runs, and a model waits on with \`wait\`.
      waits = /Script running with cell ID (\d+)/.exec(said)?.[1]
      note(waits ? `turn ${n}: still running, cell ${waits}` : `turn ${n}: tool answered: ${said}`)
      pending = `Tool answer: ${said}`
    } else pending = waits = undefined
    const call = /^CALL ([\w-]+)\.(\w+) (\{.*\})$/s.exec(mine.at(-1) ?? '')
    const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const id = `resp_${n}_${Date.now()}`
    send({ type: 'response.created', response: { id } })
    const last = mine.at(-1) ?? ''
    if (waits) {
      if (!said1) { said1 = true; note(`the wait tool: ${JSON.stringify((asked.tools ?? []).find((one) => one.name === 'wait'))}`) }
      send({ type: 'response.output_item.done', item: { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'wait', arguments: JSON.stringify({ cell_id: waits, yield_time_ms: 30000 }) } })
      send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
      res.end()
      return
    }
    if (call && pending === undefined) {
      const [, plugin, tool, args] = call
      const source = `const all = typeof ALL_TOOLS !== 'undefined' ? ALL_TOOLS.map((t) => t.name) : Object.keys(tools)
const name = all.find((n) => n.replaceAll('_', '-').includes('plugin-${plugin}--${tool.replaceAll('_', '-')}'))
if (!name) text('NO SUCH TOOL. I have: ' + all.filter((n) => n.includes('plugin')).join(' '))
else { const r = await tools[name](${args}); text(typeof r === 'string' ? r : JSON.stringify(r)) }`
      note(`turn ${n}: calling ${call[1]}.${call[2]} ${call[3]}`)
      send({ type: 'response.output_item.done', item: { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: source } })
      send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
      res.end()
      return
    }
    if (/slow/i.test(last)) {
      note(`turn ${n}: holding 120 s`)
      await new Promise((done) => setTimeout(done, 120_000))
      if (res.destroyed) {
        note(`turn ${n}: the caller left before the answer`)
        return
      }
    }
    const text = pending ?? `Answer ${n}. I see ${mine.length} messages from you: ${mine.map((m) => `"${m}"`).join(', ')}.`
    send({
      type: 'response.output_item.done',
      item: { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text }] },
    })
    send({
      type: 'response.completed',
      response: {
        id,
        usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 },
      },
    })
    res.end()
    note(`turn ${n}: answered`)
  })
}).listen(Number(port), '127.0.0.1', () => note(`listening on ${port}`))
