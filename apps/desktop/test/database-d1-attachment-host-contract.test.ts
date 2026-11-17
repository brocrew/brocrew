import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { WindowReadUnavailable } from '../src/main/db/window-read-protocol'
import type { LedgerAttachments, HistoryAncestrySeed } from '../src/main/database'
import type { DatabaseCompletionOrder } from '../src/main/database/frontend/completion-order'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { WorkAncestryRead } from '../src/main/runtime/work-ancestry'
import type { BeingDoneTracker } from '../src/main/runtime/being-done'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { ancestryHostDeps } from './lib/work-ancestry-fixture'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const id = 'fictional-attachment-order'

interface LiveAttachment {
  ordinal: number
  sink: RuntimeEventSink
  beingDone: BeingDoneTracker
  workAncestry: WorkAncestryRead
  workAncestryAfter: number
  ancestrySeed?: HistoryAncestrySeed
}

function windowSink(ownerId: string) {
  const messages: RuntimeEventMessage[] = []
  return {
    ownerId,
    alive: true,
    aPersonIsBehindIt: true,
    messages,
    send(message: RuntimeEventMessage) { messages.push(message) },
    sendLiveness() {},
  }
}

describe('the Host attachment consumes the canonical completion order', () => {
  let directory: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let attachments: LedgerAttachments
  let completions: DatabaseCompletionOrder
  let database: ReturnType<typeof composeSqliteHostDatabase>
  let created: number
  let readProviderConfig: Mock<ReturnType<typeof ancestryHostDeps>['readProviderConfig']>
  let slot: {
    ownerId: string | null
    ownerIsAPerson: boolean
    aDeliveryStartedItWithNoWindow: boolean
    session: LiveAttachment | null
  }
  let live: LiveAttachment

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-attachment-order-'))
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    const newSessionId = () => created++ === 0 ? id : `${id}-${created}`
    database = composeSqliteHostDatabase(
      db,
      store,
      directory,
      Date.now,
      {
        startEventRetention() { throw new Error('attachment fixture does not start retention') },
        drainReaders: () => host.closeAll(),
      },
      newSessionId,
    )
    created = 0
    attachments = database.attachments
    completions = database.completions
    const providerDeps = ancestryHostDeps(directory)
    readProviderConfig = vi.fn(providerDeps.readProviderConfig)
    host = await RuntimeHost.create({
      ...database,
      databaseCompletions: completions,
      store,
      createRuntime: () => new FakeRuntime('codex'),
      ...providerDeps,
      readProviderConfig,
      newSessionId,
    })
    await host.createSession({ provider: 'codex' }, null)
    await new Promise<void>((resolve) => setImmediate(resolve))
    await completions.drain()
    const slots = (host as unknown as {
      slots: Map<string, typeof slot>
    }).slots
    const held = slots.get(id)
    if (held?.session == null) throw new Error('fixture did not register the unowned session')
    slot = held
    live = held.session
    expect(slot.ownerId).toBeNull()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    slot.session = live
    vi.restoreAllMocks()
    await host.closeAll()
    await completions.seal()
    await database.lifecycle.close()
    rmSync(directory, { recursive: true, force: true })
  })

  function holdAttachmentReply() {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let reached!: () => void
    const entered = new Promise<void>((resolve) => { reached = resolve })
    const original = attachments.read.bind(attachments)
    const read = vi.spyOn(attachments, 'read').mockImplementation(async (...args) => {
      const facts = await original(...args)
      reached()
      await gate
      return facts
    })
    return { entered, release, read }
  }

  function acceptStatus(state: 'working' | 'idle', ack: Promise<void> = Promise.resolve()) {
    let reached!: () => void
    const committed = new Promise<void>((resolve) => { reached = resolve })
    const done = completions.accept(
      async () => {
        const entry = { ordinal: live.ordinal, at: 1000 + live.ordinal, event: { type: 'status', state } as const }
        store.append(id, entry.ordinal, entry.event, entry.at)
        reached()
        await ack
        return entry
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') {
          const entry = outcome.value
          live.ordinal = entry.ordinal + 1
          live.beingDone.observe(entry.event, entry.at)
          live.sink.send({ sessionId: id, ...entry })
        }
        return undefined
      },
    )
    return { done, committed }
  }

  it('captures inputs after an earlier committed receipt is acknowledged and applied', async () => {
    let acknowledge!: () => void
    const ack = new Promise<void>((resolve) => { acknowledge = resolve })
    const earlier = acceptStatus('working', ack)
    let claiming: ReturnType<RuntimeHost['claimSession']> | undefined
    try {
      await earlier.committed
      const read = vi.spyOn(attachments, 'read')
      const sink = windowSink('fictional-earlier-owner')
      claiming = host.claimSession(id, sink)
      void claiming.catch(() => {})
      await Promise.resolve()
      expect(read).not.toHaveBeenCalled()
      expect(slot.ownerId).toBeNull()
      acknowledge()
      const entry = await earlier.done
      const claimed = await claiming
      expect(claimed.history.entries.some((row) => row.ordinal === entry.ordinal)).toBe(true)
      expect(claimed.asHandedOver?.status).toBe('working')
      expect(slot.ownerId).toBe(sink.ownerId)
      expect(slot.ownerIsAPerson).toBe(true)
      expect(live.sink).toBe(sink)
    } finally {
      acknowledge()
      await Promise.allSettled([earlier.done, claiming])
    }
  })

  it('commits owner and sink before a later receipt can publish', async () => {
    const held = holdAttachmentReply()
    const sink = windowSink('fictional-later-owner')
    const claiming = host.claimSession(id, sink)
    void claiming.catch(() => {})
    let later: ReturnType<typeof acceptStatus> | undefined
    try {
      await held.entered
      later = acceptStatus('working')
      let wrote = false
      void later.committed.then(() => { wrote = true })
      await Promise.resolve()
      expect(wrote).toBe(false)
      expect(sink.messages).toEqual([])
      held.release()
      const claimed = await claiming
      const entry = await later.done
      expect(claimed.history.entries.some((row) => row.ordinal === entry.ordinal)).toBe(false)
      expect(sink.messages.filter((row) => row.ordinal === entry.ordinal)).toHaveLength(1)
      expect(slot.ownerId).toBe(sink.ownerId)
      expect(live.sink).toBe(sink)
    } finally {
      held.release()
      await Promise.allSettled([claiming, later?.done])
    }
  })

  it('lets only one queued claimant own the session and diagnoses the loser in its completion', async () => {
    const held = holdAttachmentReply()
    const first = windowSink('fictional-first-owner')
    const second = windowSink('fictional-second-owner')
    const winner = host.claimSession(id, first)
    void winner.catch(() => {})
    let loser: ReturnType<RuntimeHost['claimSession']> | undefined
    let rejected: Promise<void> | undefined
    try {
      await held.entered
      loser = host.claimSession(id, second)
      rejected = expect(loser).rejects.toMatchObject({ cause: { unavailable: 'already-open-elsewhere' } })
      held.release()
      await winner
      await rejected
      expect(held.read).toHaveBeenCalledOnce()
      expect(slot.ownerId).toBe(first.ownerId)
      expect(live.sink).toBe(first)
      expect(second.messages).toEqual([])
    } finally {
      held.release()
      await Promise.allSettled([winner, loser, rejected])
    }
  })

  it('does not claim a reloaded document even when the sink keeps its id and alive value', async () => {
    const held = holdAttachmentReply()
    const sink = windowSink('fictional-reloaded-owner')
    const claiming = host.claimSession(id, sink)
    const rejected = expect(claiming).rejects.toMatchObject({ cause: { unavailable: 'surface-gone' } })
    let closing: ReturnType<RuntimeHost['closeSessionsForOwner']> | undefined
    try {
      await held.entered
      closing = host.closeSessionsForOwner(sink.ownerId)
      expect(sink.alive).toBe(true)
      held.release()
      await rejected
      await closing
      expect(slot.ownerId).toBeNull()
      expect(live.sink).not.toBe(sink)
    } finally {
      held.release()
      await Promise.allSettled([claiming, rejected, closing])
    }
  })

  it('applies the reached ancestry prefix before a human-read failure without committing a claim', async () => {
    const failure = Object.assign(new Error('fictional human read failed'), { code: 'SQLITE_BUSY' })
    vi.spyOn(store, 'humanFinalsInWindow').mockImplementation(() => { throw failure })
    const seeded = vi.spyOn(live.workAncestry, 'seedRows')
    const sink = windowSink('fictional-failed-owner')
    await expect(host.claimSession(id, sink).catch((error: unknown) => {
      expect(seeded).toHaveBeenCalledOnce()
      expect(live.ancestrySeed).toBeDefined()
      expect(slot.ownerId).toBeNull()
      expect(live.sink).not.toBe(sink)
      throw error
    })).rejects.toBe(failure)
    await acceptStatus('idle').done
  })

  it('keeps a rejected native read from poisoning the next admitted operation', async () => {
    const failure = new Error('fictional attachment native read failed')
    vi.spyOn(attachments, 'read').mockRejectedValue(failure)
    const sink = windowSink('fictional-rejected-owner')
    await expect(host.claimSession(id, sink)).rejects.toBe(failure)
    const entry = await acceptStatus('working').done
    expect(store.eventsFrom(id, entry.ordinal, 1)).toMatchObject([{ ordinal: entry.ordinal }])
    expect(slot.ownerId).toBeNull()
    expect(live.sink).not.toBe(sink)
  })

  it('does not apply a stale history result to a replacement life or misreport a missing row', async () => {
    const held = holdAttachmentReply()
    const sink = windowSink('fictional-replacement-owner')
    const claiming = host.claimSession(id, sink)
    const rejected = expect(claiming).rejects.toBeInstanceOf(WindowReadUnavailable)
    try {
      await held.entered
      const seeded = vi.spyOn(live.workAncestry, 'seedRows')
      slot.session = { ...live, workAncestry: new WorkAncestryRead() }
      held.release()
      await rejected
      expect(seeded).not.toHaveBeenCalled()
      expect(slot.ownerId).toBeNull()
      expect(slot.session.sink).not.toBe(sink)
    } finally {
      held.release()
      await Promise.allSettled([claiming, rejected])
    }
  })

  it('does not reattach a page after an unjoined live ordinal advances', async () => {
    const held = holdAttachmentReply()
    const sink = windowSink('fictional-ordinal-owner')
    const claiming = host.claimSession(id, sink)
    const rejected = expect(claiming).rejects.toBeInstanceOf(WindowReadUnavailable)
    const ordinal = live.ordinal
    try {
      await held.entered
      live.ordinal += 1
      held.release()
      await rejected
      expect(slot.ownerId).toBeNull()
      expect(live.sink).not.toBe(sink)
    } finally {
      held.release()
      await Promise.allSettled([claiming, rejected])
      live.ordinal = ordinal
    }
  })

  it('does not let attachOpen claim an unowned conversation', async () => {
    const read = vi.spyOn(attachments, 'read')
    const sink = windowSink('fictional-list-only-owner')
    expect(await host.attachOpenSessions(sink)).toEqual([])
    expect(read).not.toHaveBeenCalled()
    expect(slot.ownerId).toBeNull()
  })

  async function twoOwnedSessions(owner: RuntimeEventSink) {
    await host.claimSession(id, owner)
    const second = await host.createSession({ provider: 'codex' }, owner)
    await new Promise<void>((resolve) => setImmediate(resolve))
    await completions.drain()
    const slots = (host as unknown as { slots: Map<string, typeof slot> }).slots
    const secondSlot = slots.get(second.sessionId)
    if (secondSlot?.session == null) throw new Error('second session was not registered')
    return { second: second.sessionId, secondLive: secondSlot.session }
  }

  it('keeps the whole owned handover ahead of a later admitted writer', async () => {
    const original = windowSink('fictional-batch-owner')
    const { second, secondLive } = await twoOwnedSessions(original)
    const held = holdAttachmentReply()
    const sink = windowSink(original.ownerId)
    const attaching = host.attachOpenSessions(sink)
    void attaching.catch(() => {})
    let later: ReturnType<typeof acceptStatus> | undefined
    try {
      await held.entered
      later = acceptStatus('working')
      let wrote = false
      void later.committed.then(() => { wrote = true })
      await Promise.resolve()
      expect(wrote).toBe(false)
      expect(live.sink).toBe(original)
      expect(secondLive.sink).toBe(original)
      held.release()
      const handed = await attaching
      const entry = await later.done
      expect(handed.map((session) => session.sessionId)).toEqual([id, second])
      expect(held.read.mock.calls.map(([sessionId]) => sessionId)).toEqual([id, second])
      expect(handed[0]?.history.entries.some((row) => row.ordinal === entry.ordinal)).toBe(false)
      expect(live.sink).toBe(sink)
      expect(secondLive.sink).toBe(sink)
      expect(sink.messages.filter((row) => row.ordinal === entry.ordinal && row.sessionId === id)).toHaveLength(1)
    } finally {
      held.release()
      await Promise.allSettled([attaching, later?.done])
    }
  })

  it('retains the earlier sink transfer when a later owned attachment read fails', async () => {
    const original = windowSink('fictional-prefix-owner')
    const { second, secondLive } = await twoOwnedSessions(original)
    const failure = new Error('fictional second attachment read failed')
    const read = attachments.read.bind(attachments)
    const reading = vi.spyOn(attachments, 'read').mockImplementation((sessionId, ...args) => {
      if (sessionId === second) return Promise.reject(failure)
      return read(sessionId, ...args)
    })
    const sink = windowSink(original.ownerId)
    await expect(host.attachOpenSessions(sink)).rejects.toBe(failure)
    expect(reading.mock.calls.map(([sessionId]) => sessionId)).toEqual([id, second])
    expect(live.sink).toBe(sink)
    expect(secondLive.sink).toBe(original)
    await acceptStatus('idle').done
  })

  it('stops before a later native read after a raw configuration fault, retaining the reached prefix', async () => {
    const original = windowSink('fictional-config-prefix-owner')
    const { second, secondLive } = await twoOwnedSessions(original)
    const status = await acceptStatus('working').done
    const failure = Object.assign(new Error('fictional attachment configuration failed'), {
      code: 'EACCES',
    })
    readProviderConfig.mockClear()
    readProviderConfig.mockImplementationOnce(() => { throw failure })
    const read = vi.spyOn(attachments, 'read')
    const native = vi.spyOn(store, 'findLive')
    const seeded = vi.spyOn(live.workAncestry, 'seedRows')
    const sink = windowSink(original.ownerId)
    await expect(host.attachOpenSessions(sink)).rejects.toBe(failure)
    expect(read.mock.calls.map(([sessionId]) => sessionId)).toEqual([id])
    expect(native.mock.calls.map(([sessionId]) => sessionId)).toEqual([id])
    expect(readProviderConfig).toHaveBeenCalledOnce()
    expect(seeded).toHaveBeenCalledOnce()
    expect(live.ancestrySeed?.through).toBe(status.ordinal)
    expect(slot.ownerId).toBe(sink.ownerId)
    expect(live.sink).toBe(sink)
    expect(secondLive.sink).toBe(original)

    const nextSink = windowSink(original.ownerId)
    const next = await host.attachOpenSessions(nextSink)
    expect(next.map((session) => session.sessionId)).toEqual([id, second])
    expect(read.mock.calls.map(([sessionId]) => sessionId)).toEqual([id, id, second])
    expect(native.mock.calls.map(([sessionId]) => sessionId)).toEqual([id, id, second])
    expect(readProviderConfig).toHaveBeenCalledTimes(3)
    expect(live.sink).toBe(nextSink)
    expect(secondLive.sink).toBe(nextSink)
    await acceptStatus('idle').done
  })

  it('keeps send nonasync and returns the direct send promise when no claim is needed', () => {
    const sending = Promise.resolve()
    const internals = host as unknown as { sendAs: (...args: unknown[]) => Promise<void> }
    const send = vi.spyOn(internals, 'sendAs').mockReturnValue(sending)
    const sink = windowSink('fictional-agent-surface')
    sink.aPersonIsBehindIt = false
    expect(host.send(id, 'fictional words', sink)).toBe(sending)
    expect(send).toHaveBeenCalledOnce()
  })

  it('waits for a soft person claim before the delivery reaches sendAs', async () => {
    slot.aDeliveryStartedItWithNoWindow = true
    const sink = windowSink('fictional-person-delivery')
    const internals = host as unknown as { sendAs: (...args: unknown[]) => Promise<void> }
    const send = vi.spyOn(internals, 'sendAs').mockImplementation(() => {
      expect(slot.ownerId).toBe(sink.ownerId)
      expect(live.sink).toBe(sink)
      return Promise.resolve()
    })
    const held = holdAttachmentReply()
    const sending = host.send(id, 'fictional words', sink)
    void sending.catch(() => {})
    try {
      await held.entered
      expect(send).not.toHaveBeenCalled()
      expect(slot.ownerId).toBeNull()
      held.release()
      await sending
      expect(send).toHaveBeenCalledOnce()
    } finally {
      held.release()
      await Promise.allSettled([sending])
    }
  })
})
