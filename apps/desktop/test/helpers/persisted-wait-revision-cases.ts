import { expect, it, vi } from 'vitest'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import type { WindowStoreReader } from '../../src/main/database/window-read-protocol'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { ReconciliationReceipt } from '../../src/shared/reconciliation-contracts'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { waitFor } from '../lib/f093-host'
import { deferred } from './quit-open-list-cases'
import type { WindowReadEngine } from '../../src/main/db/window-read-engine'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from './test-host'
import { settle } from './test-timing'

/** Count executed read statements, including those prepared before a control begins. */
export function countSqlReads(database: AppDatabase, read: (sql: string) => void): AppDatabase {
  return new Proxy(database, {
    get(target, property) {
      if (property === 'prepare')
        return (sql: string) => {
          const statement = target.prepare(sql)
          const wrapped: typeof statement = new Proxy(statement, {
            get(prepared, method) {
              const value = Reflect.get(prepared, method, prepared) as unknown
              if (typeof value !== 'function') return value
              return (...args: unknown[]) => {
                if (method === 'get' || method === 'all' || method === 'iterate') read(sql)
                const result = Reflect.apply(value, prepared, args)
                return result === prepared ? wrapped : result
              }
            },
          })
          return wrapped
        }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

export { settle }

interface PersistedWaitContext {
  host(): RuntimeHost
  replaceHost(value: RuntimeHost): void
  freezeClock(): void
  create(): Promise<{ owner: string; work: { piece: string; label: string } }>
  waiting(owner: string, piece: string, on?: Record<string, unknown>): void
  store(): SessionStore
  database(): AppDatabase
  build(reader?: WindowStoreReader): RuntimeHost
  openReconciliationReader(): WindowReadEngine
  holdStartup(): void
  now(): number
  advanceTo(at: number): void
  cycle(): Promise<void>
  notices(owner: string): readonly { event: TranscriptEvent }[]
  receipts(owner: string, piece: string): readonly ReconciliationReceipt[]
}

export function registerPersistedWaitCases({
  host,
  replaceHost,
  freezeClock,
  create,
  waiting,
  store,
  database,
  build,
  openReconciliationReader,
  holdStartup,
  now,
  advanceTo,
  cycle,
  notices,
  receipts,
}: PersistedWaitContext): void {
  it('restoring an archived holder records its expired timed wait without starting a turn', async () => {
    const { owner, work } = await create()
    const at = now() + 60_000
    const status = await agentToolsFor(host(), owner)
      .tools.find((one) => one.name === 'update_work')!
      .call({
        piece: work.label,
        status: 'Check the sample at the backstop.',
        on: { time: new Date(at).toISOString() },
      })
    expect(status.structured).toMatchObject({ outcome: 'ok' })
    expect(await host().archiveConversation(owner)).toMatchObject({ done: true })
    advanceTo(at)
    await cycle()
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    expect(host().restoreConversation(owner)).toMatchObject({ done: true })
    await cycle()
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    const line = store().rootLines(work.piece).statusLine
    expect(line?.text).toBe('The wait ended while archived.')
    expect(line?.on).toBeUndefined()
  })

  it('a give that restores an archived holder records its expired timed wait', async () => {
    const giver = await create()
    const { owner, work } = await create()
    const at = now() + 60_000
    waiting(owner, work.piece, { kind: 'time', at })
    expect(await host().archiveConversation(owner)).toMatchObject({ done: true })
    advanceTo(at)
    const given = await agentToolsFor(host(), giver.owner)
      .tools.find((one) => one.name === 'give_work')!
      .call({
        to: owner,
        profile: DEFAULT_PROFILE_ID,
        title: 'Check the next sample',
        brief: 'Check the next fictional sample.',
        definition_of_done: 'The sample is checked.',
      })
    expect(given.structured).toMatchObject({ outcome: 'ok' })
    expect(host().whenItWasArchived(owner)).toBeNull()
    const line = store().rootLines(work.piece).statusLine
    expect(line?.text).toBe('The wait ended while archived.')
    expect(line?.on).toBeUndefined()
  })

  it('a delivery that restores an archived holder records its expired timed wait', async () => {
    const sender = await create()
    const { owner, work } = await create()
    const at = now() + 60_000
    waiting(owner, work.piece, { kind: 'time', at })
    expect(await host().archiveConversation(owner)).toMatchObject({ done: true })
    advanceTo(at)
    const sent = await agentToolsFor(host(), sender.owner)
      .tools.find((one) => one.name === 'message_agent')!
      .call({ agent: owner, text: 'The fictional sample arrived.' })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
    await waitFor(() => host().whenItWasArchived(owner) === null, 'the delivery to restore it')
    const line = store().rootLines(work.piece).statusLine
    expect(line?.text).toBe('The wait ended while archived.')
    expect(line?.on).toBeUndefined()
  })

  it('keeps the archive and timed wait when the status cannot be saved', async () => {
    const { owner, work } = await create()
    const at = now() + 60_000
    waiting(owner, work.piece, { kind: 'time', at })
    expect(await host().archiveConversation(owner)).toMatchObject({ done: true })
    advanceTo(at)
    database().exec(`
      CREATE TRIGGER reject_work_status BEFORE INSERT ON events
      WHEN NEW.type = 'work_status_set'
      BEGIN SELECT RAISE(ABORT, 'fictional status write failure'); END;
    `)
    expect(host().restoreConversation(owner)).toMatchObject({ done: false })
    expect(store().rootLines(work.piece).statusLine?.on).toEqual({ kind: 'time', at })
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    database().exec('DROP TRIGGER reject_work_status')
    expect(host().restoreConversation(owner)).toMatchObject({ done: true })
    expect(store().rootLines(work.piece).statusLine?.text).toBe('The wait ended while archived.')
  })

  it('uses the persisted wait event revision across restart and distinguishes waits at the same time', async () => {
    vi.spyOn(host()['reconciliation'], 'reconcileWork').mockImplementation(() => {})
    const { owner, work } = await create()
    freezeClock()
    waiting(owner, work.piece, { kind: 'agent', piece: 'missing-first', label: 'W99.1' })
    const key = () =>
      host()
        ['reconciliation'].reconciliationReading()
        .rows.find((row) => row.piece === work.piece)?.issue?.waitKey
    const first = key()
    expect(first).toBe(
      `${owner}:${store().theActiveGeneration(owner)}:${store().rootLines(work.piece).statusLine!.revision}`,
    )
    await host().closeAll()
    replaceHost(build())
    vi.spyOn(host()['reconciliation'], 'reconcileWork').mockImplementation(() => {})
    expect(key()).toBe(first)
    const at = store().rootLines(work.piece).statusLine!.at
    waiting(owner, work.piece, { kind: 'agent', piece: 'missing-second', label: 'W99.2' })
    expect(store().rootLines(work.piece).statusLine!.at).toBe(at)
    expect(key()).toBeDefined()
    expect(key()).not.toBe(first)
  })

  it('a future time is untouched; the 60 s tick wakes a due root once and turn end ends its ladder', async () => {
    const { owner, work } = await create()
    const at = now() + 3_600_000
    waiting(owner, work.piece, { kind: 'time', at })
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    advanceTo(at)
    await cycle()
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'the reminded turn to finish',
    )
    expect(notices(owner)).toHaveLength(1)
    const queued = notices(owner)[0]!.event
    expect(queued).toMatchObject({
      text: `${work.label}: the time it was waiting for has come. Carry on with it, or say what it waits on now with update_work (on).`,
    })
    // The holder is told; a person is not, for a wait on something that has ended is its holder's.
    expect(receipts(owner, work.piece).at(-1)).toMatchObject({
      kind: 'wait-target-ended',
      step: 'person',
    })
    expect(host().workIncidentsForAPerson()).toMatchObject({
      walk: 'every-conversation-that-holds-work',
      rows: [],
    })
    await cycle()
    expect(notices(owner)).toHaveLength(1)
  })

  it.each([
    ['the first worker reply', 1],
    ['both worker replies', 2],
  ])('reads the current wait once when a commit overtakes %s', async (_, overtaken) => {
    await host().closeAll()
    holdStartup()
    const engine = openReconciliationReader()
    let replies = deferred()
    let captured = deferred()
    // A start's notice reads its open given work too (card 1344 follow-up): only the
    // reconciliation reads are held and counted here.
    const read = vi.fn<WindowStoreReader['read']>(async (query) => {
      const result = engine.read(query)
      if (query.kind !== 'reconciliation-folds') return result
      captured.resolve()
      await replies.promise
      return result
    })
    const folds = () => read.mock.calls.filter(([query]) => query.kind === 'reconciliation-folds')
    replaceHost(build({ read, close: async () => engine.close() }))
    const reconciliation = host()['reconciliation']
    vi.spyOn(reconciliation, 'reconcileWork').mockImplementation(() => {})
    const { owner, work } = await create()
    await settle()
    waiting(owner, work.piece, { kind: 'time', at: now() - 1 })
    const holders = new Set([owner])
    expect(reconciliation.reconciliationPiecesForHolders(holders)).toMatchObject([
      { piece: work.piece, issue: { kind: 'wait-target-ended' } },
    ])
    const pieces = vi.spyOn(reconciliation, 'reconciliationPiecesForHolders')
    const pass = host()['workReconciler']!.run(holders)
    try {
      for (let at = 1; at <= overtaken; at++) {
        await Promise.race([captured.promise, pass])
        expect(folds()).toHaveLength(at)
        expect(folds()[at - 1]![0]).toMatchObject({
          kind: 'reconciliation-folds',
          holders: [owner],
        })
        waiting(owner, work.piece, { kind: 'time', at: now() + at * 3_600_000 })
        const reply = replies
        replies = deferred()
        captured = deferred()
        reply.resolve()
      }
    } finally {
      replies.resolve()
      await pass
    }
    expect(folds()).toHaveLength(2)
    // The holder its own write touched is read on the main thread, never from the overtaken reply.
    expect(pieces).toHaveBeenCalledOnce()
    const snapshot = pieces.mock.calls[0]![1]
    expect(snapshot?.owners.map((one) => one.sessionId)).toEqual(overtaken === 1 ? [owner] : [])
    expect(receipts(owner, work.piece)).toEqual([])
    expect(notices(owner)).toEqual([])
  })
}
