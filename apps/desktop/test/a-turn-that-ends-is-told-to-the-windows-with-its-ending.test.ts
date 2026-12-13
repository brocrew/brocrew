import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { changeNotices } from '../src/main/runtime/change-notices'
import { announceTurnEndings } from '../src/main/runtime/turn-ending-notices'
import type { RuntimeChangeMessage } from '../src/shared/runtime-ipc'
import { migrationsFolder } from './lib/host-fixture'

/**
 * A turn that ends is announced with how it ended, out of what the write already holds: telling
 * the windows reads nothing. Fictional conversations.
 */
describe('a turn that ends is told to the windows with its ending', () => {
  const open: { db: AppDatabase; folder: string }[] = []
  afterEach(() => {
    for (const { db, folder } of open.splice(0)) {
      db.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })

  /** A store whose every row read is counted. */
  function aStore() {
    const folder = mkdtempSync(join(tmpdir(), 'fictional-turn-endings-'))
    const db = openDatabase(join(folder, 'fictional.sqlite'))
    open.push({ db, folder })
    applyMigrations(db, migrationsFolder)
    const reads = { count: 0 }
    const prepare = db.prepare.bind(db)
    db.prepare = ((sql: string) => {
      const statement = prepare(sql)
      for (const name of ['get', 'all', 'iterate'] as const) {
        const native = statement[name].bind(statement) as (...args: unknown[]) => unknown
        Object.defineProperty(statement, name, {
          configurable: true,
          writable: true,
          value: (...args: unknown[]) => (reads.count++, native(...args)),
        })
      }
      return statement
    }) as AppDatabase['prepare']
    const store = createSessionStore(db)
    for (const id of ['pages', 'index'])
      store.create({ id, provider: 'codex', profileId: 'worker', cwd: folder, approvalMode: 'ask' })
    const say = (id: string, event: Parameters<typeof store.append>[2]) =>
      store.append(id, store.nextOrdinal(id), event, 1)
    const aTurn = (id: string, state: 'completed' | 'failed' | 'interrupted') => {
      say(id, { type: 'user_turn', text: 'a fictional request' } as never)
      say(id, { type: 'turn', state } as never)
    }
    return { db, store, say, aTurn, reads }
  }

  it('names each conversation and how its turn ended, a cut one included', () => {
    const { db, say, aTurn } = aStore()
    const told: RuntimeChangeMessage[] = []
    announceTurnEndings(db, (message) => told.push(message))

    aTurn('pages', 'failed')
    say('index', { type: 'user_turn', text: 'a fictional request' } as never)
    expect(told).toEqual([
      { what: 'turn-endings', endings: [{ conversation: 'pages', ending: 'failed' }] },
    ])
    say('index', { type: 'status', state: 'ended' } as never)

    expect(told.at(-1)).toEqual({
      what: 'turn-endings',
      endings: [{ conversation: 'index', ending: 'ended' }],
    })
  })

  it('adds no database read to a turn', () => {
    const quiet = aStore()
    const told = aStore()
    const heard: RuntimeChangeMessage[] = []
    announceTurnEndings(told.db, (message) => heard.push(message))
    for (const run of [quiet, told]) {
      run.aTurn('pages', 'completed')
      run.reads.count = 0
      for (let turn = 0; turn < 20; turn++) run.aTurn('pages', 'completed')
    }

    expect(heard.length).toBeGreaterThanOrEqual(21)
    expect(quiet.reads.count).toBeGreaterThan(0)
    expect(told.reads.count).toBe(quiet.reads.count)
  })

  it('keeps every ending announced within one turn of the loop', () => {
    const sent: RuntimeChangeMessage[] = []
    let flush = () => {}
    const notices = changeNotices(
      (message) => sent.push(message),
      (run) => (flush = run),
    )
    notices.announce({
      what: 'turn-endings',
      endings: [{ conversation: 'pages', ending: 'failed' }],
    })
    notices.announce({
      what: 'turn-endings',
      endings: [{ conversation: 'index', ending: 'completed' }],
    })
    flush()

    expect(sent).toEqual([
      {
        what: 'turn-endings',
        endings: [
          { conversation: 'pages', ending: 'failed' },
          { conversation: 'index', ending: 'completed' },
        ],
      },
    ])
  })
})
