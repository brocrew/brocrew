import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { ConversationInspection } from '../src/main/runtime/host-split/conversation-inspection'
import { HISTORICAL_LEADS_OPEN_WITH, LEADS_OPEN_WITH } from '../src/main/runtime/codex-lead'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const EVERYTHING = Number.MAX_SAFE_INTEGER

describe('a reopen reads its thread leads on main, a page at a time', () => {
  let directory: string
  let db: AppDatabase
  let store: SessionStore

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-leads-'))
    db = openDatabase(join(directory, 'fictional.sqlite'))
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    store.create({
      id: 'alpha',
      provider: 'codex',
      cwd: directory,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
  })
  afterEach(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  /** A long fictional conversation: every third row a message that carries a lead. */
  function aLongConversation(rows: number): void {
    const insert = db.prepare(
      'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)',
    )
    const first = store.nextOrdinal('alpha')
    db.transaction(() => {
      for (let n = first; n < first + rows; n++)
        insert.run(
          `fictional-${n}`,
          'alpha',
          n,
          n % 3 === 0 ? 'user_turn' : 'text',
          JSON.stringify(
            n % 3 === 0
              ? { sent: `${LEADS_OPEN_WITH}\n\nfictional words ${n}`, lead: { is: 'whole' } }
              : { text: 'fictional noise' },
          ),
          n,
        )
    })()
  }

  const inspection = (windowRead: () => Promise<never>) =>
    new ConversationInspection(
      { store, windowReader: { read: windowRead, close: async () => {} } } as never,
      { freshWindowQuery: windowRead } as never,
    )
  const whole = () =>
    store.threadLeadRows!('alpha', LEADS_OPEN_WITH, EVERYTHING, HISTORICAL_LEADS_OPEN_WITH)

  it('answers even when the window worker never does', async () => {
    aLongConversation(1_000)
    const neverAnswers = vi.fn(() => new Promise<never>(() => {}))
    const read = inspection(neverAnswers).readThreadLeads('alpha', EVERYTHING)
    const late = new Promise((resolve) => setTimeout(() => resolve('still waiting'), 2_000))
    expect(await Promise.race([read, late])).toEqual(whole())
    expect(neverAnswers).not.toHaveBeenCalled()
  })

  // The read moved to the worker because one long read held main for seconds. Pages answer that.
  it('no page holds main for more than a few milliseconds on a long conversation', async () => {
    aLongConversation(60_000)
    const page = store.threadLeadRows!.bind(store)
    let pages: number[] = []
    store.threadLeadRows = (...args) => {
      const started = performance.now()
      try {
        return page(...args)
      } finally {
        pages.push(performance.now() - started)
      }
    }
    let turns = 0
    const ticking = setInterval(() => turns++, 0)
    const reading = inspection(() => new Promise<never>(() => {}))
    // A machine that pauses makes any one page look slow, but not the same page in every read.
    const reads: number[][] = []
    let read: Awaited<ReturnType<typeof reading.readThreadLeads>> | undefined
    for (let n = 0; n < 3; n++) {
      pages = []
      read = await reading.readThreadLeads('alpha', EVERYTHING)
      reads.push(pages)
    }
    clearInterval(ticking)
    store.threadLeadRows = page
    expect(read).toEqual(whole())
    expect(pages.length).toBeGreaterThan(200)
    expect(turns).toBeGreaterThan(0)
    const quickest = pages.map((_, at) => Math.min(...reads.map((one) => one[at]!)))
    expect(Math.max(...quickest)).toBeLessThan(25)
  })

  it('a reopen that is given up stops reading at once', async () => {
    aLongConversation(5_000)
    const given = new AbortController()
    const read = inspection(() => new Promise<never>(() => {})).readThreadLeads(
      'alpha',
      EVERYTHING,
      given.signal,
    )
    given.abort()
    await expect(read).rejects.toThrow()
  })
})
