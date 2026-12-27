import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { PastWorkSearchReader } from '../../src/main/database/past-work-search-reader'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore } from '../../src/main/db/session-store'
import { WorkSearch } from '../../src/main/runtime/work-search'
const MB = 1024 * 1024
const CONVERSATIONS = 3_860
const PROFILES = 60
/** Message turns of the longest conversations. The first four are counts read off a real workspace. */
const LONGEST = [20_500, 5_900, 5_400, 3_800, 10_000, 5_000, 2_500, 2_000, 1_500, 1_000, 1_000, 1_000]
/** A real conversation of 5,870 turns had about 310,000 rows. */
const OTHER_ROWS_PER_TURN = 50
const FIRST_AT = 1_790_000_000_000
const WORD = 'marmalade'
const CALLER = 'c3859'
const SMALL = 'c3000'
const longConversation = (rank: number): string => `c${rank}`

/** The same made-up numbers on every run. */
let seed = 20_261_227
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}
const upTo = (n: number): number => Math.floor(random() * n)
function logNormal(median: number, spread: number): number {
  const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  return median * Math.exp(spread * normal)
}

function build(file: string, gib: number, scale: number, migrations: string): void {
  const made = openDatabase(file)
  applyMigrations(made, migrations)
  const store = createSessionStore(made, () => FIRST_AT)
  const syllables = ['ka', 'lo', 'mi', 'ter', 'san', 'ri', 'vo', 'ne', 'du', 'pel', 'ga', 'shi']
  const words = Array.from({ length: 6_000 }, () =>
    Array.from({ length: 1 + upTo(4) }, () => syllables[upTo(syllables.length)]).join(''),
  )
  const sentences = Array.from({ length: 5_000 }, (_, at) => {
    const said = Array.from({ length: 6 + upTo(12) }, () => words[upTo(words.length)])
    if (at % 250 === 0) said.push(WORD)
    // Half of them carry a dash outside Latin-1, as ordinary writing does.
    return `${said.join(' ')}${at % 2 === 0 ? ' — so' : ''}.`
  })
  const text = (length: number): string => {
    let said = ''
    while (said.length < length) said += `${sentences[upTo(sentences.length)]} `
    return said.slice(0, length)
  }

  made.transaction(() => {
    for (let at = 0; at < CONVERSATIONS; at++)
      store.create({
        id: `c${at}`,
        provider: at % 2 === 0 ? 'codex' : 'claude',
        profileId: `profile-${at % PROFILES}`,
        cwd: '/made-up',
        approvalMode: 'ask',
      })
  })()
  made.close()
  // A connection without the store's triggers, which would be told of every row.
  const db = openDatabase(file)

  const turns = Array.from({ length: CONVERSATIONS }, (_, at) =>
    Math.max(
      2,
      Math.round((LONGEST[at] ?? Math.min(900, Math.max(2, logNormal(10, 1.3)))) * scale),
    ),
  )
  const allTurns = turns.reduce((sum, one) => sum + one, 0)
  // About 20 KB a turn is messages with their index entries, and 350 bytes a row is overhead.
  const otherBytes = Math.max(300, (gib * 1024 * MB - allTurns * 20_000) / allTurns / 50 - 350)
  const large = Math.max(200, Math.round((otherBytes - 240) / 0.2))
  const others = Array.from({ length: 200 }, (_, at): { type: string; payload: string } => {
    if (at % 5 === 0)
      return { type: 'unknown', payload: JSON.stringify({ type: 'unknown', raw: 'x'.repeat(large) }) }
    const id = `tool-${at}`
    return at % 5 < 3
      ? {
          type: 'tool_call',
          payload: JSON.stringify({ type: 'tool_call', id, name: 'Read', input: text(160) }),
        }
      : {
          type: 'tool_result',
          payload: JSON.stringify({ type: 'tool_result', id, ok: true, summary: text(200) }),
        }
  })

  const insert = db.prepare(
    `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, generation)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
  )
  db.pragma('journal_mode = OFF')
  db.pragma('synchronous = OFF')
  db.pragma('foreign_keys = OFF')
  db.pragma('cache_size = -2000000')
  let rows = 0
  let messageRows = 0
  let messageCharacters = 0
  const add = (session: string, ordinal: number, type: string, payload: string, at: number) =>
    insert.run(`e${String(rows++).padStart(9, '0')}`, session, ordinal, type, payload, at)

  /** One message: a person's, this app's own, or another conversation's, with what each row says. */
  const message = (conversation: number) => {
    const who = random()
    if (who < 0.04) return { text: text(200 + upTo(300)), humanInitiated: true }
    if (who < 0.14) return { text: text(300 + upTo(500)), attribution: 'app_authored' }
    const sender = (conversation * 7 + upTo(12)) % CONVERSATIONS
    return {
      // Agents' messages are kept inline up to 2,000 characters.
      text: text(Math.min(2_000, Math.max(80, Math.round(logNormal(900, 0.7))))),
      attribution: 'app_authored',
      relayedFrom: `c${sender}`,
      relayedFromProfile: `profile-${sender % PROFILES}`,
      says: 'note',
      drives: `piece-${conversation}-${upTo(40)}`,
    }
  }
  const userTurn = (conversation: number, turn: number): string => {
    const messages = Array.from({ length: random() < 0.25 ? 2 + upTo(4) : 1 }, () =>
      message(conversation),
    )
    const joined = messages.map((one) => one.text).join('\n\n')
    const footer = `\n\n—\nThis app adds what follows; the message above comes first.\n${text(1_500 + upTo(2_000))}`
    // On Codex the conversation's own text goes in front now and then.
    const lead = conversation % 2 === 0 && turn % 40 === 0 ? text(30_000) : null
    const sent = `${lead === null ? '' : `${lead}\n\n`}${joined}${footer}`
    return JSON.stringify({
      type: 'user_turn',
      ...(messages.length === 1 ? messages[0] : { text: joined, parts: messages }),
      sent,
      ...(lead === null ? {} : { lead: { is: 'whole', chars: lead.length } }),
    })
  }

  for (let at = 0; at < CONVERSATIONS; at++) {
    const session = `c${at}`
    db.transaction(() => {
      let ordinal = 0
      for (let turn = 0; turn < turns[at]!; turn++) {
        const when = FIRST_AT + turn * 60_000
        const payload = userTurn(at, turn)
        messageRows++
        messageCharacters += payload.length
        add(session, ordinal++, 'user_turn', payload, when)
        for (let other = 0; other < OTHER_ROWS_PER_TURN; other++) {
          const one = others[(rows + turn) % others.length]!
          add(session, ordinal++, one.type, one.payload, when + other)
          if (other % 17 === 16)
            add(
              session,
              ordinal++,
              'assistant_message',
              JSON.stringify({ type: 'assistant_message', text: text(300 + upTo(900)) }),
              when + other,
            )
        }
      }
    })()
  }
  db.pragma('journal_mode = WAL')
  const { page_count: pages } = (db.pragma('page_count') as { page_count: number }[])[0]!
  console.log(
    `BUILT ${JSON.stringify({
      gib: +((pages * 4096) / 1024 / MB).toFixed(1),
      conversations: CONVERSATIONS,
      rows,
      messageRows,
      charactersPerMessageRow: Math.round(messageCharacters / messageRows),
      longest: turns.slice(0, 6),
      largestOtherRow: large,
    })}`,
  )
  db.close()
}

/** The process's own memory that is not a mapped file, in MB. */
const processMb = (): number =>
  Math.round(Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync('/proc/self/status', 'utf8'))![1]) / 1024)


async function measure(file: string, bundle: string): Promise<void> {
  const db = openDatabase(file, { fileMustExist: true })
  const store = createSessionStore(db)
  const makeReader = () =>
    new PastWorkSearchReader(() => new Worker(bundle, { workerData: { file } }))
  let reader = makeReader()
  const search = new WorkSearch(
    { store, pastWorkSearchReader: { read: (source, caller, words) => reader.read(source, caller, words) } },
    { closed: false },
    { has: () => false },
  )

  let expected: string | undefined
  let position: string | undefined
  const run = async (label: string, cursor?: string) => {
    let peak = processMb()
    const sample = setInterval(() => (peak = Math.max(peak, processMb())), 25)
    const before = processMb()
    const began = performance.now()
    try {
      const found = await search.searchPastWork(CALLER, WORD, undefined, cursor, {})
      const ms = Math.round(performance.now() - began)
      if (!found.ok || found.hits.length === 0) throw new Error(JSON.stringify(found))
      const rss = processMb()
      const answer = JSON.stringify(found)
      if (cursor === undefined) {
        expected ??= answer
        if (answer !== expected) throw new Error('First-page answers differed')
        position = found.next_cursor ?? undefined
      }
      console.log(JSON.stringify({
        label, ms, hits: found.hits.length, more: found.next_cursor !== null,
        rssBeforeMiB: before,
        rssPeakMiB: Math.max(peak, rss),
        rssAfterMiB: rss,
      }))
      return answer
    } finally {
      clearInterval(sample)
    }
  }
  const reopen = async () => {
    await reader.close()
    await wait(3000)
    console.log(JSON.stringify({ label: 'after closing and pausing', rssMiB: processMb() }))
    reader = makeReader()
  }

  try {
    // Open the database/helper without building the index before the first measurement.
    await reader.readTranscript(SMALL, { back: 1, search: null })
    await run('first search')
    await run('same search with the index loaded')
    for (let n = 1; n <= 3; n++) {
      await reopen()
      await run('first search after closing ' + n)
      await run('same search with the index loaded ' + n)
    }
    if (position === undefined) throw new Error('Need a cursor to compare paging after close')
    const next = await run('next page with the index loaded', position)
    await reopen()
    if ((await run('next page after closing', position)) !== next)
      throw new Error('Next page differed after closing')
  } finally {
    await reader.close()
    store.closePastWorkSearch()
    db.close()
  }
}

const [mode, file, second, third] = process.argv.slice(2) as [string, string, string, string]
if (mode === 'build')
  build(file, Number(second), Number(third), join(process.env.APP_FOLDER!, 'src/main/db/migrations'))
else
  measure(file, second).catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
