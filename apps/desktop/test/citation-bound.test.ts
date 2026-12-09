import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type RuntimeEvent } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { toWireEvent } from '../src/main/runtime/event-wire'
import {
  applyEvent,
  createTranscript,
  type MemoryRecallItem,
} from '../src/renderer/src/lib/transcript'

/**
 * 🔴 **319 · what a REPLAYED citation may hand the renderer.**
 *
 * ⛔ **Replay is a trust boundary and nothing schema-parses it.** `toPersistedEvents` CASTS the
 * stored payload after `JSON.parse` — that is the rule `216` §2 and `318 M10` are both about — so a
 * ledger row written by a later build, or edited on disk, can otherwise hand the renderer an
 * unbounded array of unbounded strings and watch it paint them into the DOM.
 *
 * ⚑ **The bound is the ADAPTER's own rule, not a second copy.** `boundStoredEvent` calls
 * `boundRecall`, which is the function `codex/normalize.ts` runs on the wire — `169` §1, because two
 * sets of ceilings means one path shipping rows the other rejects.
 *
 * ⚠️ **Three doors, all crossed here**: the IPC boundary (`toWireEvent`, which re-validates against
 * the schema and degrades what fails), the database, and the fold.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = join(here, '../src/main/db/migrations')

let dir: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-319-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrationsDir)
  store = createSessionStore(db)
  store.create({ id: 'sess_r', provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

type MemoryRecallEvent = Extract<RuntimeEvent, { type: 'memory_recall' }>

const replayed = (ordinal: number): MemoryRecallEvent =>
  store.events('sess_r')[ordinal]!.event as MemoryRecallEvent

describe('319 · a citation is bounded on the way back out of the ledger', () => {
  it('⚑ a well-formed row is replayed untouched — or "bounded" would mean "always discards"', () => {
    const clean = {
      type: 'memory_recall' as const,
      entries: [{ path: 'MEMORY.md', lineStart: 1, lineEnd: 3, note: 'the user’s full name' }],
      threadIds: ['019c6e27-e55b-73d1-87d8-4e01f1f75043'],
      source: 'memoryCitation',
    }
    store.append('sess_r', 0, clean, 1)
    expect(replayed(0)).toEqual(clean)
  })

  it('crosses the IPC boundary intact, and folds into exactly one row', () => {
    // ⚠️ `toWireEvent` re-validates against the schema and DEGRADES what fails, so a bound that
    // produced a row the schema rejects would lose the citation silently at this door.
    const wire = toWireEvent('codex', {
      type: 'memory_recall',
      entries: [{ path: 'MEMORY.md', lineStart: 1, lineEnd: 3, note: 'the user’s full name' }],
      threadIds: ['019c6e27-e55b-73d1-87d8-4e01f1f75043'],
      source: 'memoryCitation',
    })
    expect(wire.type).toBe('memory_recall')

    const state = createTranscript()
    applyEvent(state, wire)
    const rows = state.items.filter((item) => item.kind === 'memoryRecall') as MemoryRecallItem[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.entries[0]!.note).toBe('the user’s full name')
    expect(rows[0]!.threadIds).toEqual(['019c6e27-e55b-73d1-87d8-4e01f1f75043'])
  })

  it('⛔ a stored row with NO entries draws nothing rather than an empty heading', () => {
    // The adapter cannot emit one; the replay path can, once a build's caps have moved. Pushed, it
    // renders a heading claiming a recall with no file behind it — the bare "used memory" row.
    const state = createTranscript()
    applyEvent(state, { type: 'memory_recall', entries: [], source: 'memoryCitation' })
    expect(state.items.filter((item) => item.kind === 'memoryRecall')).toHaveLength(0)
    // 193: the paired positive on the same fold, so this cannot pass over a dead transcript.
    applyEvent(state, {
      type: 'memory_recall',
      entries: [{ path: 'MEMORY.md' }],
      source: 'memoryCitation',
    })
    expect(state.items.filter((item) => item.kind === 'memoryRecall')).toHaveLength(1)
  })
})

/**
 * 🔴 **332 · a launch row is bounded on the way back out too** — the same `216` §2 rule its two
 * neighbours in `boundStoredEvent` state, on the third event that carries a path.
 *
 * ⚠️ **Replay is a trust boundary.** A stored payload is broadly cast after `JSON.parse`, so a row
 * written by a later build — or edited on disk — can otherwise hand the renderer an unbounded string
 * to paint and a number to print.
 */
describe('332 · the launch row survives the ledger, or draws nothing', () => {
  const back = (ordinal: number) =>
    store.events('sess_r')[ordinal]!.event as {
      type: string
      index: string
      beside: number
      lookedAt?: number
    }

  it('carries an ordinary row through untouched', () => {
    // ⛔ **The control that makes every assertion below a bound rather than a coincidence.**
    store.append('sess_r', 0, { type: 'memory_loaded', index: '/h/memory/MEMORY.md', beside: 4 }, 1)

    expect(back(0)).toEqual({ type: 'memory_loaded', index: '/h/memory/MEMORY.md', beside: 4 })
  })

  /**
   * 🔴 **604 · the look time is a DECLARED key, and this is the test that says so.**
   *
   * ⛔ **The arm this file tests constructs its answer rather than spreading it**, so a field added
   * to `MemoryLoadedEvent` and not added there is carried on the wire and dropped on the next
   * replay. ⚠️ A row that said *when this app looked* until the app restarted, and then stopped,
   * is worse than one that never said it — so the bound and the field land together.
   */
  it('⚑ 604 · carries a look time through the ledger', () => {
    const LOOKED_AT = Date.parse('2026-09-20T14:02:00.000Z')
    store.append(
      'sess_r',
      0,
      { type: 'memory_loaded', index: '/h/memory/MEMORY.md', beside: 4, lookedAt: LOOKED_AT },
      1,
    )

    expect(back(0)).toEqual({
      type: 'memory_loaded',
      index: '/h/memory/MEMORY.md',
      beside: 4,
      lookedAt: LOOKED_AT,
    })
  })
})
