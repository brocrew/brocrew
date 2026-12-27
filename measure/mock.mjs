// A stand-in model for Codex and Claude Code on a throwaway walk server: a test aid, not product code.
// Codex reaches it as OpenAI's Responses API (/v1/responses); Claude Code as Anthropic's Messages
// API (/v1/messages, streamed or not, and /v1/messages/count_tokens).
// It answers every turn with the person messages it was sent, so a walk can see what history arrived.
// A message containing "slow" is answered only after 120 s, so a turn can be cut mid-way.
// A message "CALL <brobot tool> <json args>" makes it call that BroCrew tool through Codex's exec
// tool; the turn then ends with the tool's answer quoted word for word.
// usage: node mock.mjs <port> <log file>
import { createServer } from 'node:http'
import { appendFileSync, existsSync } from 'node:fs'

const [port, logFile] = process.argv.slice(2)
let turns = 0
let toolsLogged = false
let pending
/** "slow 300" holds the answer 300 s; plain "slow" 120 s. */
const held = (text) => Number(/slow (\d+)/i.exec(text)?.[1] ?? 120)
const note = (line) => appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`)

const textOf = (item) =>
  (Array.isArray(item.content) ? item.content : [])
    .map((part) => part.text ?? '')
    .join('')
    .trim()

/** The person's words in a message: its text, without reminders, and before BroCrew's footer. */
const personSaid = (text) => {
  const said = text.split('\n\n—\nThis app adds')[0].trim().split('\n\n')
  return said.find((one) => /slow \d|BACKGROUND .+ THEN/.test(one)) ?? said.at(-1)
}

/**
 * "JOB {tool, args, check: {tool, args}, find, after} THEN": makes the call after some seconds and then does
 * what it is told: cut off = check first, and repeat only what isn't there; not carried out = once more in a minute.
 */
const jobOf = (text) => { const m = /JOB (\{.*\}) THEN/s.exec(text ?? ''); return m ? JSON.parse(m[1]) : undefined }
const nextOf = (job, results) => {
  let doing = 'call', tries = 0, checks = 0, pause = job.after ?? 0; const did = []
  for (const r of results) {
    const cell = /Script running with cell ID (\w+)/.exec(r)?.[1]
    if (cell) { if (r === results.at(-1)) return { doing: 'wait', cell, pause: 0 }; continue }
    const cut = /may or may not have been carried out/.test(r), away = /was not carried out/.test(r), old = /call was interrupted/.test(r)
    if (doing === 'call') tries++; else checks++
    did.push(`${doing}: ${cut ? 'CUT OFF' : away ? 'NOT CARRIED OUT' : old ? 'INTERRUPTED' : 'an answer'}`)
    if (doing === 'check') {
      if (cut || away || old) { if (checks > 6) return { say: `COULD NOT CHECK. [${did.join(', ')}]` }; pause = 45; continue }
      if (r.includes(job.find)) return { say: `IT WAS THERE ALREADY, NOT REPEATED. [${did.join(', ')}]` }
      doing = 'call'; pause = 0; continue
    }
    if (cut || old) { doing = 'check'; pause = 45; continue }
    if (away) { if (tries >= 2) return { say: `LEFT UNDONE, BROCREW IS AWAY. [${did.join(', ')}]` }; pause = 60; continue }
    return { say: `DONE. [${did.join(', ')}] ${r.slice(0, 200)}` }
  }
  return { doing, pause }
}
const QUESTION = (n) => ({ who_answers: 'a-person', question: `Which flour, try ${n}?`, options: ['Rye', 'Wheat'] })
// Made-up conversations for pictures: what the person says, what the agent answers, and how it gets there.
const STORY = {
  'Where are the files for the phone?': { reply: 'Here they are:\n\n- `/home/walk/w/phone/notes.txt`\n- `/home/walk/w/phone/report.md`\n- `/home/walk/w/phone/page.html`\n- `/home/walk/w/phone/loaf.png`\n- `/home/walk/w/phone/prices.pdf`\n- `/home/walk/w/phone/large.txt`\n- `/home/walk/w/phone/oven.bin`\n- `/home/walk/w/phone/closed.txt`\n- `/home/walk/w/phone/leaves.txt`' },
  'Why does the checkout page take so long?': { reply: 'The product list is loaded twice on every visit. I wrote down what I found, with the times before and after, in reports/checkout.md.\n\nShall I fix it?' },
  'Yes, fix it.': { as: 'slow 900', reply: 'Done.' },
  'Run the long import test in the background.': { as: 'BACKGROUND sleep 3000 THEN', reply: "It runs in the background. I'll look at the result when it's done." },
  'Write the release notes.': { reply: 'The release notes are in /tmp/walk-story/release-notes.md.' },
  'Tidy up the old branches.': { reply: 'Done. 14 old branches are gone; main and the two open ones stay.' },
}
const HEARD = (body) => (body.match(/your background work there stopped|stopped your background work/g) ?? []).length
const BETWEEN = 'BETWEEN THE STEPS: the first one is through.'

/**
 * "NIGHT {who, min, gap, words, kb, big, ask, run} THEN": steady work for so many minutes. Every step says a line of its
 * own word by word, takes `gap` seconds over it, and runs one numbered command that prints `kb` kilobytes (25 every
 * `big`th step). With `ask` it only talks until that minute, and then runs `run`, which needs a person's yes.
 * One line per step goes into night.log: the time it was asked for, who, and which.
 */
const nightOf = (text) => { const m = /NIGHT (\{.*?\}) THEN/s.exec(text ?? ''); return m ? JSON.parse(m[1]) : undefined }
const begun = new Map(), nightLog = (line) => appendFileSync(logFile.replace(/[^/]*$/, 'night.log'), `${new Date().toISOString()} ${line}\n`)
const rest = (ms) => new Promise((done) => setTimeout(done, ms))
async function nightStep(spec, results, speak, run, finish) {
  const from = begun.get(spec.who) ?? Date.now(); begun.set(spec.who, from)
  const gone = () => (Date.now() - from) / 60000, n = results + 1
  if (spec.ask !== undefined) {
    if (results) { nightLog(`${spec.who} MADE IT`); return finish(`${spec.who} MADE IT.`) }
    while (gone() < spec.ask) { speak(`${spec.who} thinks. `); await rest(15000) }
    nightLog(`${spec.who} ASKS`); return run(spec.run)
  }
  if (gone() >= spec.min) { nightLog(`${spec.who} DONE after ${results}`); return finish(`${spec.who} NIGHT DONE after ${results} steps.`) }
  nightLog(`${spec.who} step ${n}`)
  speak(`${spec.who} says ${n}. `)
  const words = spec.words ?? 40, each = ((spec.gap ?? 20) * 1000) / words, beat = Math.max(1, Math.ceil(20 / Math.max(each, 0.01)))
  for (let i = 0; i < words; i++) { speak(`word${i} of a made-up thought, `); if (i % beat === beat - 1) await rest(each * beat) }
  if (spec.names) speak(`Next comes notes/plan-${n % 7}.md. `)
  const kb = spec.big && n % spec.big === 0 ? 25 : (spec.kb ?? 3)
  run(`echo "STEP ${n} of ${spec.who}"; head -c ${Math.round(kb * 750)} /dev/urandom | base64 -w 100`)
}

/** Claude Code's Messages API: every turn answered with the person messages it was sent. */
async function answerClaude(req, res, body) {
  const asked = JSON.parse(body || '{}')
  if (req.url.includes('/count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }))
    return
  }
  const blocks = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []))
  const lastNight = asked.stream && (asked.tools ?? []).some((tool) => tool.name === 'Bash') ? (asked.messages ?? []).findLastIndex((m) => m.role === 'user' && blocks(m).some((b) => b.type === 'text' && /NIGHT \{.*?\} THEN/s.test(b.text))) : -1
  if (lastNight >= 0) {
    const later = asked.messages.slice(lastNight + 1), newer = later.some((m) => m.role === 'user' && blocks(m).some((b) => b.type === 'text' && /MORNING \d/.test(b.text)))
    if (!newer) {
      const spec = nightOf(blocks(asked.messages[lastNight]).map((b) => b.text ?? '').join('\n')), results = later.flatMap(blocks).filter((b) => b.type === 'tool_result').length
      const say = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`), id = `msg_night_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      say({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
      let open = false
      const speak = (text) => { if (!open) say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); open = true; say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }) }
      const end = (reason) => { say({ type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 10 } }); say({ type: 'message_stop' }); res.end() }
      const close = () => { if (open) say({ type: 'content_block_stop', index: 0 }) }
      await nightStep(spec, results, speak, (command) => { close(); const i = open ? 1 : 0; say({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: {} } }); say({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: 'A made-up step' }) } }); say({ type: 'content_block_stop', index: i }); end('tool_use') }, (text) => { speak(text); close(); end('end_turn') })
      return
    }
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
  if (HEARD(body)) note(`claude turn ${n}: heard ${HEARD(body)} times what stopped; the last words: ${JSON.stringify(mine.at(-1)).slice(0, 220)}`)
  const told = STORY[mine.at(-1)], last = told?.as ?? mine.at(-1) ?? ''
  const id = `msg_standin_${n}_${Date.now()}`
  const parts = (asked.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content.map((part) => ({ role: m.role, ...part })) : [{ role: m.role, type: 'text', text: m.content }]))
  for (const p of parts.filter((one) => one.type === 'tool_result')) note(`claude turn ${n}: tool answered: ${JSON.stringify(p.content).slice(0, 300)}`)
  const seen = `I also see ${parts.filter((p) => p.role === 'assistant' && p.type === 'text').length} answers of mine and ${parts.filter((p) => p.type === 'tool_result').length} command results.`
  // "STEPS <one> NEXT <two> THEN": two commands in one turn, with words of the agent's own between them.
  const steps = /STEPS (.+?) NEXT (.+?) THEN/.exec(last), since = parts.slice(parts.findLastIndex((p) => p.role === 'user' && p.type === 'text' && /STEPS .+? THEN/.test(p.text ?? '')) + 1).filter((p) => p.type === 'tool_result').length
  // "BACKGROUND <command> THEN": left running in the background; its ending wakes Claude, which then begins a turn by itself.
  const behind = /JOB \{/.test(last) ? null : /BACKGROUND (.+?) THEN/.exec(last), after = behind ? parts.slice(parts.findLastIndex((p) => p.role === 'user' && p.type === 'text' && /BACKGROUND .+? THEN/.test(p.text ?? '')) + 1) : []
  const run = steps ? steps[since + 1] : behind ? behind[1] : /RUN (.+?) THEN/.exec(last)?.[1]
  // one command for each time it was asked to run one
  const alreadyRan = steps ? since >= 2 : behind ? after.some((p) => p.type === 'tool_result') : parts.filter((p) => p.type === 'tool_result').length >= mine.filter((m) => /RUN .+? THEN/.test(m)).length
  if (run && !alreadyRan && asked.stream && /AFTER (\d+) seconds/.test(last)) await new Promise((done) => setTimeout(done, Number(/AFTER (\d+) seconds/.exec(last)[1]) * 1000))
  if (run && asked.stream && !alreadyRan && (asked.tools ?? []).some((tool) => tool.name === 'Bash')) {
    note(`claude turn ${n}: runs ${run}`)
    const say = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    say({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
    const i = steps && since === 1 ? 1 : 0
    if (i) { say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: BETWEEN } }); say({ type: 'content_block_stop', index: 0 }) }
    say({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: 'Bash', input: {} } })
    say({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: run, description: 'A made-up step', ...(behind ? { run_in_background: true } : {}) }) } })
    say({ type: 'content_block_stop', index: i })
    say({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } })
    say({ type: 'message_stop' })
    res.end()
    return
  }
  if (/slow/i.test(last) && asked.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`)
    note(`claude turn ${n}: holding ${held(last)} s`)
    await new Promise((done) => setTimeout(done, held(last) * 1000))
    if (res.destroyed) {
      note(`claude turn ${n}: the caller left before the answer`)
      return
    }
  }
  const knows = parts.filter((p) => p.type === 'tool_result' || (p.role === 'assistant' && p.type === 'text' && p.text === BETWEEN)).map((p) => (p.type === 'text' ? p.text : JSON.stringify(p.content))).join(' + ')
  const woken = JSON.stringify(after).includes('task-notification') || (asked.messages ?? []).slice(-1).some((m) => JSON.stringify(m).includes('task-notification'))
  const asks = /ASK AFTER (\d+) seconds/.exec(last)
  if (asks && asked.stream) {
    const got = parts.slice(parts.findLastIndex((p) => p.role === 'user' && p.type === 'text' && /ASK AFTER/.test(p.text ?? '')) + 1).filter((p) => p.type === 'tool_result').map((p) => JSON.stringify(p.content))
    if (got.length === 0 || (got.length < 3 && /interrupted/.test(got.at(-1)))) {
      if (got.length === 0) await new Promise((done) => setTimeout(done, Number(asks[1]) * 1000))
      note(`claude turn ${n}: asks, try ${got.length + 1}; read before: ${got.at(-1) ?? 'nothing'}`)
      const say = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      say({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
      say({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: 'mcp__brobot__ask_question', input: {} } })
      say({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(QUESTION(got.length + 1)) } })
      say({ type: 'content_block_stop', index: 0 }); say({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } }); say({ type: 'message_stop' }); res.end()
      return
    }
  }
  const job = asked.stream ? jobOf(last) : undefined; let ended
  // "TIMER <minutes> THEN": Claude's own timer, once, in so many minutes. "REPLY WHEN DONE": looks at what ended and hands the piece back.
  const timer = /TIMER (\d+) THEN/.exec(last), madeTimer = parts.some((p) => p.type === 'tool_use' && p.name === 'CronCreate'), piece = /piece (W[\d.]*\d)/.exec(body)?.[1]
  const replies = after.filter((p) => p.type === 'tool_result').slice(1).map((p) => JSON.stringify(p.content))
  const own = timer && !madeTimer ? ['CronCreate', (() => { const d = new Date(Date.now() + Number(timer[1]) * 60000); return { cron: `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`, prompt: 'The timer went off.', recurring: false } })()] : /REPLY WHEN DONE/.test(last) && woken && replies.length === 0 ? ['mcp__brobot__reply_to_parent', { piece, outcome: 'done', summary: 'The made-up job is through.' }] : /ASK AGAIN/.test(last) && woken && replies.length === 0 ? ['Bash', { command: 'touch /home/walk/w/walk-note-after.txt', description: 'The next made-up step' }] : undefined
  if (own && asked.stream) {
    note(`claude turn ${n}: calls ${own[0]} ${JSON.stringify(own[1])}; offered: ${(asked.tools ?? []).some((t) => t.name === own[0])}`)
    const say = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    say({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
    say({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: own[0], input: {} } })
    say({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(own[1]) } })
    say({ type: 'content_block_stop', index: 0 }); say({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } }); say({ type: 'message_stop' }); res.end()
    return
  }
  if (/REPLY WHEN DONE/.test(last) && replies.length) { ended = `REPLIED, AND WAS TOLD: ${replies.at(-1).slice(0, 300)}`; note(`claude turn ${n}: ${ended}`) }
  // "MANY [{tool, args}, ...] THEN": all of these calls in one turn, one after the other in one message, and then the answer.
  const many = asked.stream ? /MANY (\[.*\]) THEN/s.exec(last) : null
  if (many) {
    const answers = parts.slice(parts.findLastIndex((p) => p.role === 'user' && p.type === 'text' && /MANY \[/.test(p.text ?? '')) + 1).filter((p) => p.type === 'tool_result')
    if (answers.length === 0) {
      const say = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' }); say({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
      JSON.parse(many[1]).forEach(({ tool, args }, i) => { say({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `toolu_${n}_${i}_${Date.now()}`, name: `mcp__brobot__${tool}`, input: {} } }); say({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) } }); say({ type: 'content_block_stop', index: i }) })
      say({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } }); say({ type: 'message_stop' }); res.end(); return
    }
    ended = `ALL ${answers.length} DONE.`
  }
  if (job) {
    const got = parts.slice(parts.findLastIndex((p) => p.role === 'user' && p.type === 'text' && /JOB \{/.test(p.text ?? '')) + 1).filter((p) => p.type === 'tool_result').map((p) => (typeof p.content === 'string' ? p.content : JSON.stringify(p.content)))
    const next = nextOf(job, got); ended = next.say; if (got.length) note(`job ${job.find}: told: ${got.at(-1).slice(0, 420)}`)
    if (!ended) {
      const [tool, input] = next.doing === 'call' ? [job.tool, job.args] : [job.check.tool, job.check.args]
      await new Promise((done) => setTimeout(done, next.pause * 1000)); note(`job ${job.find}: ${next.doing} ${tool}`)
      const say = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      say({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
      say({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: `mcp__brobot__${tool}`, input: {} } })
      say({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } })
      say({ type: 'content_block_stop', index: 0 }); say({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } }); say({ type: 'message_stop' }); res.end()
      return
    }
    note(`job ${job.find}: ENDS: ${ended}`)
  }
  const text = ended ? `Answer ${n}. ${ended}` : told ? told.reply : asks ? `Answer ${n}. ASKED.` : /What did you do/.test(last) ? `Answer ${n}. I REMEMBER: ${knows}` : behind ? (woken ? `Answer ${n}. WOKEN BY MY OWN WORK.` : `Answer ${n}. LEFT IT RUNNING.`) : steps ? `Answer ${n}. BOTH STEPS ARE DONE.` : `Answer ${n}. I see ${mine.length} messages from you: ${mine.map((m) => `"${m}"`).join(', ')}. ${seen}`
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

/**
 * What Claude sends of the tool servers' own words, one line whenever it changes: BroCrew's instructions from their
 * first words to their last, each made-up server's, the reminder of what was shown in the newest message, and
 * what is written where something was cut.
 */
let arrived = ''
const MADE_UP = ['bakery', 'market', 'weather', 'garden']
const itsWords = (name) => `The ${name} server. ` + `Ask it about the ${name}, one thing at a time, and say which day you mean. `.repeat(26) + `These were the last words of ${name}.`
const howWhole = (body) => {
  let asked; try { asked = JSON.parse(body) } catch { return }
  const strings = []; const walk = (x) => { if (typeof x === 'string') strings.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk) }; walk(asked)
  const start = 'These tools reach the app you are running inside', last = 'ask with ask_question.'
  const own = strings.filter((t) => t.includes(start)).map((t) => { const from = t.indexOf(start), to = t.indexOf(last, from); return to < 0 ? `CUT: ${JSON.stringify(t.slice(from + 1500, from + 2300))}` : `WHOLE, ${to + last.length - from} characters, then ${JSON.stringify(t.slice(to + last.length, to + last.length + 60))}` })
  const others = MADE_UP.filter((n) => strings.some((t) => t.includes(`The ${n} server. `))).map((n) => `${n} ${strings.some((t) => t.includes(`These were the last words of ${n}.`)) ? 'whole' : 'CUT'}`)
  if (own.length === 0 && others.length === 0) return
  const newest = (asked.messages ?? asked.input ?? []).filter((x) => x.role === 'user').at(-1), text = JSON.stringify(newest ?? ''), at = text.lastIndexOf('Shown to the person here, latest first:')
  const line = `INSTRUCTIONS ${[...new Set(own)].join(' || ') || 'NONE'} | others: ${others.join(', ') || 'none'} (each ${itsWords('bakery').length}) | reminder in the newest message: ${at < 0 ? 'no' : text.slice(at, at + 620)}`
  if (line === arrived) return
  arrived = line; note(`turn ${line}`)
}

/** Made-up tool servers with long words of their own, at /mcp/<name>. */
const answerTools = (req, res, body) => {
  const name = req.url.split('/')[2]
  if (req.method !== 'POST') { res.writeHead(405).end(); return }
  const { id, method, params } = JSON.parse(body || '{}')
  if (id === undefined) { res.writeHead(202).end(); return }
  const result = method === 'initialize' ? { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1.0.0' }, instructions: itsWords(name) }
    : method === 'tools/list' ? { tools: [{ name: `ask_${name}`, description: `Ask about the ${name}.`, inputSchema: { type: 'object', properties: {} } }] } : {}
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
}

createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', async () => {
    if (req.url.startsWith('/mcp/')) { answerTools(req, res, body); return }
    howWhole(body)
    // A key this machine's provider no longer takes, while the test says so.
    if (existsSync('/tmp/walk-refuse') && !/walk-second-key/.test(`${req.headers.authorization} ${req.headers['x-api-key']}`)) {
      note(`${req.method} ${req.url.split('?')[0]} -> 401`)
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify(/responses/.test(req.url) ? { error: { message: 'Incorrect API key provided: sk-ficti****-key. You can find your API key at https://platform.openai.com/account/api-keys.', type: 'invalid_request_error', param: null, code: 'invalid_api_key' } } : { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }))
      return
    }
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
    const all = asked.input ?? [], at = all.findLastIndex((i) => i.type === 'message' && i.role === 'user' && /NIGHT \{.*?\} THEN/s.test(textOf(i)))
    if (at >= 0 && !all.slice(at + 1).some((i) => i.type === 'message' && i.role === 'user' && /MORNING \d/.test(textOf(i)))) {
      const spec = nightOf(textOf(all[at])), results = all.slice(at + 1).filter((i) => /_call_output$/.test(i.type)).length
      const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`), id = `night_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'response.created', response: { id: `resp_${id}` } })
      let said = '', open = false
      const speak = (text) => { if (!open) send({ type: 'response.output_item.added', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${id}`, content: [] } }); open = true; said += text; send({ type: 'response.output_text.delta', item_id: `msg_${id}`, output_index: 0, content_index: 0, delta: text }) }
      const close = () => { if (open) send({ type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${id}`, content: [{ type: 'output_text', text: said }] } }) }
      const end = () => { send({ type: 'response.completed', response: { id: `resp_${id}`, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } }); res.end() }
      await nightStep(spec, results, speak, (cmd) => { close(); send({ type: 'response.output_item.done', item: { type: 'custom_tool_call', id: `ctc_${id}`, call_id: `call_${id}`, name: 'exec', input: `const r = await tools.exec_command(${JSON.stringify({ cmd, ...(spec.ask === undefined ? {} : { sandbox_permissions: 'require_escalated', justification: 'A made-up step', prefix_rule: [cmd.split(' ')[0]] }) })});\ntext(typeof r === 'string' ? r : JSON.stringify(r))` } }); end() }, (text) => { speak(text); close(); end() })
      return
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
    if (HEARD(body)) note(`turn ${n}: heard ${HEARD(body)} times what stopped; the last words: ${JSON.stringify(mine.at(-1)).slice(0, 220)}`)
    note(`turn ${n}: ${mine.length} person messages: ${JSON.stringify(mine)}`)
    const last_item = (asked.input ?? []).at(-1)
    if (last_item?.type === 'custom_tool_call_output' || last_item?.type === 'function_call_output') {
      const out = last_item.output
      const said = typeof out === 'string' ? out : JSON.stringify(out)
      note(`turn ${n}: tool answered: ${said}`)
      pending = `Tool answer: ${said}`
    } else pending = undefined
    const call = /^CALL (\w+) (\{.*\})$/s.exec(mine.at(-1) ?? '')
    const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const id = `resp_${n}_${Date.now()}`
    send({ type: 'response.created', response: { id } })
    const last = mine.at(-1) ?? ''
    // "RUN! <command> THEN" asks to run it outside the sandbox, so a person is asked first.
    const steps = /STEPS (.+?) NEXT (.+?) THEN/.exec(last), input = asked.input ?? [], results = (from) => input.slice(from).filter((i) => /_call_output$/.test(i.type)), since = results(input.findLastIndex((i) => i.type === 'message' && i.role === 'user' && /STEPS .+? THEN/.test(textOf(i))) + 1).length
    const does = steps ? steps[since + 1] : /RUN!? (.+?) THEN/.exec(last)?.[1], outside = /RUN! /.test(last)
    if (steps && since === 1) send({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text: BETWEEN }] } })
    // Codex may put a message of its own after a result, so results are counted from the person's message on.
    const ranOnce = !steps && results(input.findLastIndex((i) => i.type === 'message' && i.role === 'user' && /RUN!? .+? THEN/.test(textOf(i))) + 1).length > 0
    const job = jobOf(last); let ended
    if (job) {
      const got = results(input.findLastIndex((i) => i.type === 'message' && i.role === 'user' && /JOB \{/.test(textOf(i))) + 1).map((i) => (typeof i.output === 'string' ? i.output : JSON.stringify(i.output)))
      const next = nextOf(job, got); ended = next.say; if (got.length) note(`job ${job.find}: told: ${got.at(-1).slice(0, 420)}`)
      if (!ended) {
        const [tool, args] = next.doing === 'call' ? [job.tool, job.args] : [job.check.tool, job.check.args]
        await new Promise((done) => setTimeout(done, next.pause * 1000)); note(`job ${job.find}: ${next.doing} ${next.doing === 'wait' ? next.cell : tool}`)
        send({ type: 'response.output_item.done', item: next.doing === 'wait' ? { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'wait', arguments: JSON.stringify({ cell_id: next.cell, yield_time_ms: 60000 }) } : { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: `const r = await tools.mcp__brobot__${tool}(${JSON.stringify(args)});\ntext(typeof r === 'string' ? r : JSON.stringify(r))` } })
        send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
        res.end()
        return
      }
      note(`job ${job.find}: ENDS: ${ended}`)
    }
    const asks = /ASK AFTER (\d+) seconds/.exec(last)
    if (asks) {
      const got = results(input.findLastIndex((i) => i.type === 'message' && i.role === 'user' && /ASK AFTER/.test(textOf(i))) + 1).map((i) => JSON.stringify(i.output))
      if (got.length === 0 || (got.length < 3 && /interrupted/.test(got.at(-1)))) {
        if (got.length === 0) await new Promise((done) => setTimeout(done, Number(asks[1]) * 1000))
        note(`turn ${n}: asks, try ${got.length + 1}; read before: ${got.at(-1) ?? 'nothing'}`)
        send({ type: 'response.output_item.done', item: { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: `const r = await tools.mcp__brobot__ask_question(${JSON.stringify(QUESTION(got.length + 1))});\ntext(typeof r === 'string' ? r : JSON.stringify(r))` } })
        send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
        res.end()
        return
      }
    }
    if (does && (steps ? since < 2 : !ranOnce)) {
      if (/AFTER (\d+) seconds/.test(last)) await new Promise((done) => setTimeout(done, Number(/AFTER (\d+) seconds/.exec(last)[1]) * 1000))
      const said = /<cwd>(.*?)<\/cwd>/.exec(body)?.[1]
      note(`turn ${n}: works in ${said}`)
      note(`turn ${n}: runs ${does}`)
      const source = `const names = Object.keys(tools).filter((one) => /exec|shell/.test(one));\nconst r = await (tools.exec_command ? tools.exec_command(${JSON.stringify({ cmd: does, ...(outside ? { sandbox_permissions: 'require_escalated', justification: 'A made-up step', prefix_rule: [does.split(' ')[0]] } : {}) })}) : tools.shell_command({ command: ${JSON.stringify(does)} }));\ntext(names.join(',') + ' ' + (typeof r === 'string' ? r : JSON.stringify(r)))`
      send({ type: 'response.output_item.done', item: { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: source } })
      send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
      res.end()
      return
    }
    if (call && pending === undefined) {
      const source = `const r = await tools.mcp__brobot__${call[1]}(${call[2]});\ntext(typeof r === 'string' ? r : JSON.stringify(r))`
      note(`turn ${n}: calling ${call[1]} ${call[2]}`)
      send({ type: 'response.output_item.done', item: { type: 'custom_tool_call', id: `ctc_${n}`, call_id: `call_${n}`, name: 'exec', input: source } })
      send({ type: 'response.completed', response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } })
      res.end()
      return
    }
    if (/slow/i.test(last)) {
      note(`turn ${n}: holding ${held(last)} s`)
      await new Promise((done) => setTimeout(done, held(last) * 1000))
      if (res.destroyed) {
        note(`turn ${n}: the caller left before the answer`)
        return
      }
    }
    const knows = () => input.filter((i) => /_call_output$/.test(i.type) || (i.type === 'message' && i.role === 'assistant' && textOf(i).includes(BETWEEN))).map((i) => (i.type === 'message' ? BETWEEN : typeof i.output === 'string' ? i.output : JSON.stringify(i.output))).join(' + ')
    const text = ended ? `Answer ${n}. ${ended}` : STORY[mine.at(-1)] ? STORY[mine.at(-1)].reply : asks ? `Answer ${n}. ASKED.` : /What did you do/.test(last) ? `Answer ${n}. I REMEMBER: ${knows()}` : steps ? `Answer ${n}. BOTH STEPS ARE DONE.` : pending ?? `Answer ${n}. I see ${mine.length} messages from you: ${mine.map((m) => `"${m}"`).join(', ')}. I also see ${(asked.input ?? []).filter((item) => item.type === 'message' && item.role === 'assistant').length} answers of mine.`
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
