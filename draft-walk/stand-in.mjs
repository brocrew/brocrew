// A made-up model for Claude Code that does what the person's words say. Lines of the newest message, in order:
//   CALL <brocrew tool> <json>   OWN <the program's own tool> <json>   BASH <command>   PLUGIN <server> <tool> <json>   SAY <words>
// "open the second one" is understood from the rows the app says are on the screen. Then it ends with SAY, or with the last tool's answer.
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'
const [port, folder] = process.argv.slice(2), note = (l) => appendFileSync(`${folder}/model.log`, `${new Date().toISOString()} ${l}\n`)
const ORDINAL = { first: 1, second: 2, third: 3, fourth: 4 }
let n = 0; const shown = new Set()
const clock = (o) => appendFileSync(`${folder}/clock.log`, `${JSON.stringify(o)}\n`)
const said = (c) => (typeof c === 'string' ? c : (c ?? []).map((p) => p.text ?? '').join(''))
createServer((req, res) => {
  let body = ''; req.on('data', (d) => (body += d)); req.on('end', async () => {
    if (req.url.includes('count_tokens')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}')
    if (req.method !== 'POST' || !/^\/v1\/messages/.test(req.url)) return void res.writeHead(404).end('{}')
    const came = Date.now(), asked = JSON.parse(body || '{}'), turn = ++n, id = `made_up_${turn}`
    const items = (asked.messages ?? []).flatMap((m) => (typeof m.content === 'string' ? [{ role: m.role, type: 'text', text: m.content }] : (m.content ?? []).map((p) => ({ role: m.role, ...p }))))
    const message = { id, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } }
    if (!asked.stream) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' }))
    const at = items.findLastIndex((p) => p.role === 'user' && p.type === 'text' && /This app adds what follows/.test(p.text ?? ''))
    const [words, app = ''] = (items[at]?.text ?? '').split('\n—\nThis app adds what follows')
    const steps = words.split('\n').flatMap((line) => {
      const call = /^\s*(CALL) (\w+) (\{.*\})\s*$/.exec(line), plugin = /^\s*PLUGIN (\S+) (\w+) (\{.*\})\s*$/.exec(line), bash = /^\s*BASH (.+)$/.exec(line), own = /^\s*OWN (\w+) (\{.*\})\s*$/.exec(line)
      if (call) return [{ name: `mcp__brobot__${call[2]}`, input: JSON.parse(call[3]) }]
      if (own) return [{ name: own[1], input: JSON.parse(own[2]) }]
      if (plugin) return [{ name: `mcp__${plugin[1]}__${plugin[2]}`, input: JSON.parse(plugin[3]) }]
      return bash ? [{ name: 'Bash', input: { command: bash[1], description: 'A made-up step' } }] : []
    })
    const which = ORDINAL[/open the (\w+) one/i.exec(words)?.[1]?.toLowerCase()]
    if (which) { const row = app.split('\n').find((l) => l.trim().startsWith(`${which}. `)), of = /\((?:request|id) ([^,)\s]+)/.exec(row ?? '')?.[1]; steps.push({ name: 'mcp__brobot__open_in_window', input: { kind: 'question', target: of ?? 'NOTHING IS SAID OF THE SCREEN' } }) }
    if (/who needs me/i.test(words)) steps.push({ name: 'mcp__brobot__waiting_for_person', input: {} })
    const after = items.slice(at + 1), uses = new Map(after.filter((p) => p.type === 'tool_use').map((p) => [p.id, p.name]))
    const back = after.filter((p) => p.type === 'tool_result'), done = back.filter((p) => uses.get(p.tool_use_id) !== 'ToolSearch'), looked = back.length - done.length
    const has = (t) => (asked.tools ?? []).some((one) => one.name === t), next = steps[done.length]
    if (done.length === 0 && looked === 0) { note(`TURN ${turn} of ${String(asked.metadata?.user_id ?? '').slice(-8)}: ${JSON.stringify(words.trim().slice(0, 1600))}`); const s = /On the person's screen as they wrote:\n((?: {2}.*\n?)+)/.exec(app); if (s) note(`  TOLD OF THE SCREEN ${JSON.stringify(s[1])}`) }
    if (done.length) note(`  ANSWER ${done.length} of ${uses.get(done.at(-1).tool_use_id)}: ${JSON.stringify(said(done.at(-1).content).slice(0, 8000))}`)
    // Once: which of the app's tools this request carries in full, and which only by name.
    if (!shown.has('tools') && has('mcp__brobot__open_in_window')) { shown.add('tools'); const full = (asked.tools ?? []).map((t) => t.name).filter((t) => /^mcp__brobot__/.test(t)), text = JSON.stringify([asked.system, asked.messages]); note(`  IN FULL ${full.join(' ')} | ALSO BY NAME ${full.filter((t) => new RegExp(`(^|[^\\w])${t}(\\\\n|[^\\w])`).test(text)).join(' ') || 'none'} | give_work by name ${text.includes('mcp__brobot__give_work')}`) }
    let block
    if (next && !has(next.name) && has('ToolSearch') && looked < 3) block = { name: 'ToolSearch', input: { query: `select:${next.name}`, max_results: 3 } }
    else if (next && !has(next.name) && next.name !== 'Bash') { note(`  NOT OFFERED ${next.name}`); block = `NOT OFFERED ${next.name}` }
    else if (next) block = next
    else block = /^\s*SAY (.+)$/m.exec(words)?.[1].replaceAll('\\n', '\n') ?? (done.length ? `Done ${turn}: ${said(done.at(-1).content).slice(0, 300)}` : 'MADE-UP ANSWER')
    // A model thinks before it passes something on: these rounds need the moment it does.
    if (/, round \d/.test(block.input?.message ?? '')) { await new Promise((r) => setTimeout(r, 1200)); note(`  CALLS ${block.name}`) }
    // An agent that takes its time over some of them: the person's next words then come before its answer.
    if (done.length === 0 && /closes at nine, round [135]\./.test(words) && /via assistant/.test(words)) await new Promise((r) => setTimeout(r, 4000))
    // Give the assistant's confirmation time to appear before the fictional recipient replies.
    if (
      done.length === 0 &&
      /The ferry leaves at six\.\s+Please read the fictional harbour menu\.\s+via assistant/.test(words)
    ) await new Promise((resolve) => setTimeout(resolve, 4000))
    const tool = typeof block !== 'string', say = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' }); say({ type: 'message_start', message })
    say({ type: 'content_block_start', index: 0, content_block: tool ? { type: 'tool_use', id: `toolu_${turn}_${Date.now()}`, name: block.name, input: {} } : { type: 'text', text: '' } })
    say({ type: 'content_block_delta', index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block } })
    say({ type: 'content_block_stop', index: 0 }); say({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }); say({ type: 'message_stop' }); res.end(); clock({ n: turn, came, went: Date.now(), first: done.length === 0 && looked === 0, gives: tool ? block.name : 'words', kb: Math.round(body.length / 102.4) / 10, tools: Object.fromEntries((asked.tools ?? []).filter((t) => /^mcp__brobot__/.test(t.name)).map((t) => [t.name.slice(13), JSON.stringify(t).length])) })
  })
}).listen(Number(port), '127.0.0.1', () => note('ready'))
