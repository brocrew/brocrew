import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime, type FakeSessionHandle, type StartOptions } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { HistoryAncestrySeed, LedgerHistoryPages } from '../src/main/database'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { WorkAncestryRead } from '../src/main/runtime/work-ancestry'
import { ancestryHostDeps } from './lib/work-ancestry-fixture'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const id = 'fictional-history-page-caller'

class Runtime extends FakeRuntime {
  handle!: FakeSessionHandle
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    this.handle = await super.start(options)
    return this.handle
  }
}

interface LiveHistory {
  ordinal: number
  ancestrySeed?: HistoryAncestrySeed
  workAncestry: WorkAncestryRead
  workAncestryAfter: number
}

describe('an async history page updates only the admitted live ancestry', () => {
  let directory: string
  let db: AppDatabase
  let store: SessionStore
  let pages: LedgerHistoryPages
  let runtime: Runtime
  let host: RuntimeHost
  let database: Awaited<ReturnType<typeof composeSqliteHostDatabase>>
  let slot: { session: LiveHistory | null }
  let live: LiveHistory
  let received: (() => void) | undefined

  async function providerReceipt(): Promise<void> {
    const delivered = new Promise<void>((resolve) => { received = resolve })
    runtime.handle.simulateProviderCommands({
      commands: [{ name: 'fictional-page-command', description: 'A provider receipt' }],
    })
    await delivered
    received = undefined
  }

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-history-page-caller-'))
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    runtime = new Runtime('codex')
    const newSessionId = () => id
    database = await composeSqliteHostDatabase(
      db,
      store,
      directory,
      Date.now,
      {
        startEventRetention() { throw new Error('this read fixture does not start retention') },
        drainReaders: () => host.closeAll(),
      },
      newSessionId,
    )
    pages = database.historyPages
    host = await RuntimeHost.create({
      ...database,
      databaseCompletions: database.completions,
      store,
      createRuntime: () => runtime,
      ...ancestryHostDeps(directory),
      newSessionId,
    })
    await host.createSession({ provider: 'codex' }, {
      ownerId: 'fictional-page-owner',
      alive: true,
      aPersonIsBehindIt: true,
      sendLiveness() {},
      send(message) {
        if (message.event.type === 'provider_commands') received?.()
      },
    })
    await providerReceipt()
    const slots = (host as unknown as {
      slots: Map<string, { session: LiveHistory | null }>
    }).slots
    const held = slots.get(id)
    if (held?.session == null) throw new Error('fixture did not register a live session')
    slot = held
    live = held.session
  })

  afterEach(async () => {
    slot.session = live
    vi.restoreAllMocks()
    await host.closeAll()
    await database.completions.seal()
    await database.lifecycle.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('reads the committed frontier only after the earlier write acknowledgement updates the live ordinal', async () => {
    const ordinal = Math.max(live.ordinal, store.nextOrdinal(id))
    let release!: () => void
    const acknowledgement = new Promise<void>((resolve) => { release = resolve })
    let written!: () => void
    const nativeWrite = new Promise<void>((resolve) => { written = resolve })
    const write = database.completions.accept(
      async () => {
        store.append(id, ordinal, { type: 'status', state: 'idle' }, 100)
        written()
        await acknowledgement
        return ordinal
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') live.ordinal = Math.max(live.ordinal, outcome.value + 1)
        return undefined
      },
    )
    await nativeWrite
    const read = vi.spyOn(pages, 'read')
    const answer = host.latestHistory(id)
    try {
      expect(read).not.toHaveBeenCalled()
      expect(store.events(id).at(-1)?.ordinal).toBe(ordinal)
      release()
      await write
      const page = await answer
      expect(read).toHaveBeenCalledOnce()
      expect(page.entries.some((entry) => entry.ordinal === ordinal && entry.event.type === 'status')).toBe(true)
      expect(live.ancestrySeed?.through).toBe(ordinal)
    } finally {
      release()
      await Promise.allSettled([write, answer])
    }
  })

  it('applies the reached ancestry effect before surfacing the original human read failure', async () => {
    const failure = Object.assign(new Error('fictional human read failed'), { code: 'SQLITE_BUSY' })
    const seeded = vi.spyOn(live.workAncestry, 'seedRows')
    const began = vi.spyOn(live.workAncestry, 'beginDelivery')
    vi.spyOn(store, 'humanFinalsInWindow').mockImplementation(() => { throw failure })
    await expect(host.latestHistory(id).catch((error: unknown) => {
      expect(seeded).toHaveBeenCalledOnce()
      expect(began).toHaveBeenCalledOnce()
      expect(live.ancestrySeed?.through).toBe(store.nextOrdinal(id) - 1)
      throw error
    })).rejects.toBe(failure)
  })

  it('does not invent an ancestry update when the earlier native query fails', async () => {
    const failure = new Error('fictional ancestry read failed')
    const previous = live.ancestrySeed
    live.ancestrySeed = undefined
    const seeded = vi.spyOn(live.workAncestry, 'seedRows')
    vi.spyOn(store, 'ancestryContext').mockImplementation(() => { throw failure })
    await expect(host.latestHistory(id)).rejects.toBe(failure)
    expect(seeded).not.toHaveBeenCalled()
    expect(live.ancestrySeed).toBeUndefined()
    live.ancestrySeed = previous
  })

  it.each(['replacement', 'ordinal advance'] as const)(
    'returns a materialized page without overwriting ancestry after %s',
    async (change) => {
      const outcome = await pages.read(id, { turns: 1, maxEvents: 100 })
      if (!outcome.ok) throw outcome.error
      let release!: (value: Awaited<ReturnType<typeof pages.read>>) => void
      const pending = new Promise<Awaited<ReturnType<typeof pages.read>>>((resolve) => { release = resolve })
      let entered!: () => void
      const reading = new Promise<void>((resolve) => { entered = resolve })
      const read = vi.spyOn(pages, 'read').mockImplementation(() => { entered(); return pending })
      const previous = live.ancestrySeed
      const seeded = vi.spyOn(live.workAncestry, 'seedRows')
      const answer = host.latestHistory(id)
      try {
        await reading
        expect(read).toHaveBeenCalledOnce()
        if (change === 'replacement') {
          slot.session = { ...live, workAncestry: new WorkAncestryRead() }
        } else {
          live.ordinal += 1
        }
        release(outcome)
        expect(await answer).toEqual(outcome.page)
        expect(seeded).not.toHaveBeenCalled()
        expect(live.ancestrySeed).toBe(previous)
        if (change === 'replacement') expect(slot.session?.ancestrySeed).toBe(previous)
      } finally {
        release(outcome)
        await Promise.allSettled([answer])
      }
    },
  )

  it('also rejects a delayed failure without applying its ancestry prefix to a newer live ordinal', async () => {
    const failure = new Error('fictional delayed human read failed')
    const materialized = await pages.read(id, { turns: 1, maxEvents: 100 })
    if (!materialized.ok) throw materialized.error
    let release!: () => void
    let entered!: () => void
    const reading = new Promise<void>((resolve) => { entered = resolve })
    const pending = new Promise<Awaited<ReturnType<LedgerHistoryPages['read']>>>((resolve) => {
      release = () => resolve({ ok: false, error: failure, ancestry: materialized.ancestry })
    })
    const read = vi.spyOn(pages, 'read').mockImplementation(() => { entered(); return pending })
    const seeded = vi.spyOn(live.workAncestry, 'seedRows')
    const answer = host.latestHistory(id)
    const rejection = expect(answer).rejects.toBe(failure)
    try {
      await reading
      expect(read).toHaveBeenCalledOnce()
      live.ordinal += 1
      release()
      await rejection
      expect(seeded).not.toHaveBeenCalled()
    } finally {
      release()
      await Promise.allSettled([answer, rejection])
    }
  })
})
