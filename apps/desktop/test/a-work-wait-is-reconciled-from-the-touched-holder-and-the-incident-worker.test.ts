import { waitFor } from './lib/f093-host'
import { settle } from './helpers/persisted-wait-revision-cases'
import type { WorkReconciliationEvent } from '../src/shared/reconciliation-contracts'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { type WindowStoreReader } from '../src/main/database/window-read-protocol'
import { WINDOW_READ_BOUNDS, WindowReadUnavailable } from '../src/main/database/window-reads'
import { type RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import {
  installWorkWaitFixture,
  userData,
  db,
  store,
  host,
  handles,
  clock,
  build,
  setHost,
  setClock,
  setKeepTurnsOpen,
  setFirstLoad,
  setStampsAvailable,
  tick,
  window,
  record,
  receipts,
  notices,
  cycle,
  giveToNewWorker,
  create,
  waiting,
} from './helpers/a-work-wait-fixture'

/**
 * A work wait is reconciled without a window: the giver's new wait, startup reconciliation, the
 * touched-holder passes, indexed receipt reads and the incident worker. The third of four files that
 * split `a-work-wait-is-reconciled.test.ts`, with the same describe name.
 */

describe('a work wait is reconciled without a window', () => {
  installWorkWaitFixture()

  it('a giver new wait never inherits an old person receipt before the next tick', async () => {
    setKeepTurnsOpen(true)
    const { owner } = await create()
    const given = (
      await giveToNewWorker(owner, {
        profile: 'fictional-idle-worker',
        title: 'Fictional result',
        brief: 'Check it.',
        definition_of_done: 'Checked.',
      })
    ).structured as Record<string, unknown>
    expect(given).toMatchObject({ outcome: 'ok' })
    const holder = given.agent as string
    const piece = given.piece as string
    waiting(holder, piece)
    const finish = (index: number) =>
      (
        handles[index] as unknown as {
          machine: { completeTurn(state: 'completed'): void }
        }
      ).machine.completeTurn('completed')
    await waitFor(() => store.theOpenTurn(holder) !== null, 'original worker turn')
    finish(1)
    await waitFor(
      () =>
        receipts(holder, piece).some((one) => one.step === 'holder' && one.outcome === 'delivered'),
      'holder reminder',
    )
    await waitFor(() => store.theOpenTurn(holder) !== null, 'reminded worker turn')
    finish(1)
    await waitFor(() => store.theOpenTurn(holder) === null, 'the reminder turn to end')
    setClock(clock + 60 * 60_000)
    await cycle()
    await waitFor(
      () =>
        receipts(holder, piece).some((one) => one.step === 'giver' && one.outcome === 'delivered'),
      'giver turn',
    )
    await waitFor(() => store.theOpenTurn(owner) !== null, 'giver reminder turn')
    finish(0)
    await cycle()
    await waitFor(
      () => receipts(holder, piece).some((one) => one.step === 'person'),
      'old wait person phase',
    )
    // Its giver is an agent, so the last step names no row for a person.
    expect(host.workIncidentsForAPerson().rows.some((one) => one.piece === piece)).toBe(false)
    await host.send(owner, 'Set a new short wait on the work.', window)
    await waitFor(() => store.theOpenTurn(owner) !== null, 'giver own running turn')
    expect(store.theOpenTurn(holder)).toBeNull()
    // Hold the scheduled pass so this control reads the ledger before any reconciliation.
    ;(host as unknown as { workReconciler: { close(): void } }).workReconciler.close()
    const previous = receipts(holder, piece).at(-1)!.incident
    const at = clock + 60_000
    const { tools } = agentToolsFor(host, owner)
    expect(
      (
        await tools
          .find((one) => one.name === 'update_work')!
          .call({
            piece,
            status: 'Until the new short time',
            on: { time: new Date(at).toISOString() },
          })
      ).structured,
    ).toMatchObject({ outcome: 'ok' })
    await settle()
    expect(host.workIncidentsForAPerson().rows.some((one) => one.piece === piece)).toBe(false)
    setClock(at)
    expect(receipts(holder, piece).at(-1)?.incident).toBe(previous)
    expect(store.theOpenTurn(owner)).not.toBeNull()
    expect(store.theOpenTurn(holder)).toBeNull()
    expect(host.workIncidentsForAPerson().rows.some((one) => one.piece === piece)).toBe(false)
  })

  it('startup reconciliation waits for the first window load without holding the launch', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await host.closeAll()
    let loaded!: () => void
    setFirstLoad(
      new Promise<void>((resolve) => {
        loaded = resolve
      }),
    )
    setHost(build())
    await settle()
    expect(notices(owner)).toHaveLength(0)
    loaded()
    await waitFor(() => notices(owner).length === 1, 'deferred startup reminder')
  })

  it('a newly recorded valid time wait gets a fresh wake if it expires before the next scan', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await cycle()
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'the first ladder',
    )
    const first = receipts(owner, work.piece)[0]!.incident
    const at = clock + 3_600_000
    const tool = agentToolsFor(host, owner).tools.find((one) => one.name === 'update_work')!
    expect(
      (
        await tool.call({
          piece: work.label,
          status: 'Until the new time',
          on: { time: new Date(at).toISOString() },
        })
      ).structured,
    ).toMatchObject({ outcome: 'ok' })
    setClock(at)
    await cycle()
    expect(notices(owner)).toHaveLength(2)
    expect(
      receipts(owner, work.piece).some((one) => one.incident === first && one.step === 'resolved'),
    ).toBe(true)
    expect(
      new Set(
        receipts(owner, work.piece)
          .filter((one) => one.step === 'holder')
          .map((one) => one.incident),
      ).size,
    ).toBe(2)
  })

  it('a cross-holder target ending is found in its touched pass without a tick', async () => {
    const a = await create()
    const b = await create()
    const given = await giveToNewWorker(b.owner, {
      profile: 'cross-holder-worker',
      title: 'Target',
      brief: 'A fictional target.',
      definition_of_done: 'A checked result.',
    })
    const target = given.structured as { piece: string; label: string; agent: string }
    await settle()
    waiting(a.owner, a.work.piece, { kind: 'agent', piece: target.piece, label: target.label })
    const engine = (
      host as unknown as { workReconciler: { run(owners?: ReadonlySet<string>): Promise<void> } }
    ).workReconciler
    await engine.run()
    expect(receipts(a.owner, a.work.piece)).toEqual([])
    record(target.agent, {
      type: 'work_replied',
      piece: target.piece,
      outcome: 'done',
      summary: 'Checked.',
      resources: [],
    })
    await settle()
    expect(receipts(a.owner, a.work.piece)[0]).toMatchObject({
      kind: 'wait-target-ended',
      step: 'holder',
    })
  })

  it.each([false, 0, [], {}, '', 'x'.repeat(513)].map((key) => ({ key })))(
    'an invalid receipt piece key $key cannot authorize an empty history',
    async ({ key }) => {
      const { owner, work } = await create()
      waiting(owner, work.piece)
      const ordinal = store.nextOrdinal(owner)
      db.prepare(
        'INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at) VALUES (?,?,?,?,?,?,?)',
      ).run(
        'invalid-key',
        owner,
        0,
        ordinal,
        'work_reconciliation',
        JSON.stringify({
          type: 'work_reconciliation',
          piece: key,
          incident: 'invalid',
          kind: 'wait-target-ended',
          since: clock,
          step: 'person',
          outcome: 'listed',
        }),
        tick(),
      )
      expect(() => receipts(owner, work.piece)).toThrow('could not be read')
      await cycle()
      expect(notices(owner)).toHaveLength(0)
      expect(host.workIncidentsForAPerson().rowsUnread).toBeGreaterThan(0)
    },
  )

  it('async notice freshness reads the carried piece directly and persists its exact reference', async () => {
    const { owner, work } = await create()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    ;(handles[0] as unknown as { checkSignIn(): Promise<boolean> }).checkSignIn = async () => {
      await gate
      return false
    }
    try {
      waiting(owner, work.piece)
      await cycle()
      const receipt = receipts(owner, work.piece).find((one) => one.step === 'holder')!
      expect(receipt).toBeDefined()
      const point = vi.spyOn(store, 'reconciliationReceipts')
      const own = vi.spyOn(store, 'reconciliationReceiptsForOwner')
      const legacy = vi.fn(() => {
        throw new Error('an unbounded notice history read was attempted')
      })
      Object.assign(store, { reconciliationNotice: legacy })
      const check = host['reconciliation']
      expect(check.reconciliationNoticeStillGoes(owner, receipt.messageId!, work.piece)).toBe(true)
      expect(point).toHaveBeenCalledWith(owner, work.piece)
      expect(own).not.toHaveBeenCalled()
      expect(legacy).not.toHaveBeenCalled()
      expect(notices(owner)[0]!.event).toMatchObject({ about: work.piece })
      expect(check.reconciliationNoticeStillGoes(owner, receipt.messageId!, 'not-this-piece')).toBe(
        false,
      )
      expect(check.reconciliationNoticeStillGoes(owner, receipt.messageId!)).toBe(false)
      expect(check.reconciliationNoticeStillGoes(owner, 'not-this-message', work.piece)).toBe(false)
    } finally {
      release()
    }
    await settle()
  })

  it.each(['withdraw', 'answer'] as const)(
    'a giver request %s revisits its waiting holder without a tick',
    async (ending) => {
      const { owner } = await create()
      setKeepTurnsOpen(true)
      const call = async (who: string, name: string, input: Record<string, unknown>) => {
        const answer = (
          await agentToolsFor(host, who)
            .tools.find((one) => one.name === name)!
            .call(input)
        ).structured as Record<string, unknown>
        expect(answer).toMatchObject({ outcome: 'ok' })
        return answer
      }
      await call(owner, 'create_agent', { profile_slug: 'request-holder' })
      const a = await call(owner, 'give_work', {
        profile: 'request-holder',
        to: 'new',
        conversation_title: 'Waiting work',
        title: 'Waiting work',
        brief: 'A fictional piece.',
        definition_of_done: 'Checked.',
      })
      await call(owner, 'create_agent', { profile_slug: 'request-answerer' })
      const b = await call(owner, 'give_work', {
        profile: 'request-answerer',
        to: 'new',
        conversation_title: 'Other work',
        title: 'Other work',
        brief: 'Another fictional piece.',
        definition_of_done: 'Checked.',
      })
      await settle()
      const asked = await call(owner, 'ask_question', {
        who_answers: 'an-agent',
        agent: b.label,
        question: 'Which fictional result?',
        interrupt: false,
      })
      const question = asked.question as string
      await call(owner, 'update_work', {
        piece: a.piece,
        status: 'Waiting for the requested answer',
        on: { agent: question },
      })
      ;(
        handles[1] as unknown as { machine: { completeTurn(state: 'completed'): void } }
      ).machine.completeTurn('completed')
      await settle()
      expect(receipts(a.agent as string, a.piece as string)).toEqual([])
      if (ending === 'withdraw') await call(owner, 'withdraw_question', { question })
      else
        await call(b.agent as string, 'answer_question', {
          question,
          answers: [{ part: 'answer', answer: ['Checked.'] }],
          interrupt: false,
        })
      await settle()
      expect(receipts(a.agent as string, a.piece as string)[0]).toMatchObject({
        kind: 'wait-target-ended',
        step: 'holder',
      })
    },
  )

  it('writes verify only the changed piece receipts and never reread the owner history', async () => {
    const { owner, work } = await create()
    await settle()
    const history = vi.spyOn(store, 'reconciliationReceiptsForOwner')
    const point = vi.spyOn(store, 'reconciliationReceipts')
    waiting(owner, work.piece)
    await cycle()
    expect(receipts(owner, work.piece).length).toBeGreaterThan(0)
    expect(history).not.toHaveBeenCalled()
    expect(
      point.mock.calls.every(([holder, piece]) => holder === owner && piece === work.piece),
    ).toBe(true)
  })

  it('indexed receipt reads keep generations and reject unread history', async () => {
    const { owner, work } = await create()
    const row: WorkReconciliationEvent = {
      type: 'work_reconciliation',
      incident: 'old',
      piece: work.piece,
      kind: 'wait-target-ended',
      since: clock,
      step: 'person',
      outcome: 'listed',
    }
    record(owner, row)
    record(owner, { ...row, incident: 'other', piece: 'another-piece' })
    expect(receipts(owner, work.piece).map((one) => one.incident)).toEqual(['old'])
    const insert = db.prepare(
      'INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at) VALUES (?,?,?,?,?,?,?)',
    )
    insert.run(
      'next-generation',
      owner,
      1,
      0,
      'work_reconciliation',
      JSON.stringify({ ...row, incident: 'next' }),
      tick(),
    )
    expect(receipts(owner, work.piece).map((one) => one.incident)).toEqual(['old', 'next'])
    insert.run(
      'torn-receipt',
      owner,
      0,
      store.nextOrdinal(owner),
      'work_reconciliation',
      '{',
      tick(),
    )
    expect(() => receipts(owner, work.piece)).toThrow('could not be read')
  })

  it('receipt reads use only the open pieces instead of the owner history', async () => {
    const { owner, work } = await create()
    await settle()
    waiting(owner, work.piece, { kind: 'time', at: clock + 3_600_000 })
    const point = vi.spyOn(store, 'reconciliationReceipts')
    const batch = vi.spyOn(store, 'reconciliationReceiptsForOwner')
    await (
      host as unknown as { workReconciler: { run(owners: ReadonlySet<string>): Promise<void> } }
    ).workReconciler.run(new Set([owner]))
    expect(point).toHaveBeenCalledTimes(1)
    expect(point).toHaveBeenCalledWith(owner, work.piece)
    expect(batch).not.toHaveBeenCalled()
  })

  it('a turn ending reconciles its touched holder without enumerating the whole roster', async () => {
    const { owner } = await create()
    await settle()
    const roster = vi.spyOn(store, 'reconciliationOwners')
    await host.send(owner, 'A fictional ordinary turn.', window)
    await settle()
    expect(roster).not.toHaveBeenCalled()
  })

  it('reuses only incident dependencies until a write, with the same canonical answer', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await host.interrupt(owner, window)
    await cycle()
    const held = vi.spyOn(store, 'messagesWaitingIn')
    const stop = vi.spyOn(store, 'lastAskToStop')
    const slots = (host as unknown as { slots: Map<string, unknown> }).slots
    const adopted = new Map(slots)
    slots.clear()
    try {
      const first = host.workIncidentsForAPerson()
      expect(first.rows).toHaveLength(1)
      const calls = [held.mock.calls.length, stop.mock.calls.length]
      expect(calls.every((n) => n > 0)).toBe(true)
      expect(host.workIncidentsForAPerson()).toEqual(first)
      expect([held.mock.calls.length, stop.mock.calls.length]).toEqual(calls)
      record(owner, {
        type: 'message_queued',
        messageId: 'fictional-drive',
        text: 'Carry on.',
        kind: 'work',
      })
      const changed = host.workIncidentsForAPerson()
      expect(changed.rows).toEqual([])
      expect(held.mock.calls.length).toBeGreaterThan(calls[0]!)
      const after = [held.mock.calls.length, stop.mock.calls.length]
      expect(host.workIncidentsForAPerson()).toEqual(changed)
      expect([held.mock.calls.length, stop.mock.calls.length]).toEqual(after)
      setStampsAvailable(false)
      expect(host.workIncidentsForAPerson()).toEqual(changed)
      record(owner, {
        type: 'message_unqueued',
        messageId: 'fictional-drive',
        text: 'Carry on.',
        reason: 'sent',
      })
      const canonical = host.workIncidentsForAPerson()
      expect(canonical.rows).toHaveLength(1)
      setStampsAvailable(true)
      expect(host.workIncidentsForAPerson()).toEqual(canonical)
      const starts = (host as unknown as { startsInFlight: Map<string, Promise<string>> })
        .startsInFlight
      starts.set(owner, Promise.resolve(owner))
      try {
        expect(host.workIncidentsForAPerson().rows).toEqual([])
      } finally {
        starts.delete(owner)
      }
      expect(host.workIncidentsForAPerson()).toEqual(canonical)
      expect(() =>
        db.transaction(() => {
          record(owner, {
            type: 'message_queued',
            messageId: 'fictional-rolled-back',
            kind: 'work',
            text: 'Uncommitted words.',
          })
          expect(host.workIncidentsForAPerson().rows).toEqual([])
          throw new Error('fictional rollback')
        })(),
      ).toThrow('fictional rollback')
      expect(host.workIncidentsForAPerson()).toEqual(canonical)
      const beforeExternal = held.mock.calls.length
      const external = openDatabase(join(userData, 'brobot2.sqlite'))
      try {
        external
          .prepare(
            "UPDATE events SET payload = ? WHERE session_id = ? AND type = 'message_unqueued'",
          )
          .run(
            JSON.stringify({
              type: 'message_unqueued',
              messageId: 'fictional-drive',
              text: 'Changed externally.',
              reason: 'sent',
            }),
            owner,
          )
      } finally {
        external.close()
      }
      expect(host.workIncidentsForAPerson()).toEqual(canonical)
      expect(held.mock.calls.length).toBeGreaterThan(beforeExternal)
    } finally {
      for (const [id, slot] of adopted) slots.set(id, slot)
    }
  })

  it('reads incident facts off the writer and sees a just-written held message or ending', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await host.interrupt(owner, window)
    await cycle()
    ;(host as unknown as { workReconciler: { close(): void } }).workReconciler.close()
    clearInterval(
      (host as unknown as { reconciliationTimer: ReturnType<typeof setInterval> })
        .reconciliationTimer,
    )
    const slots = (host as unknown as { slots: Map<string, unknown> }).slots
    const adopted = new Map(slots)
    slots.clear()
    const engine = new WindowReadEngine(join(userData, 'brobot2.sqlite'))
    const deps = (host as unknown as { deps: RuntimeHostDeps }).deps
    const nativeHeld = vi.spyOn(store, 'messagesWaitingIn').mockImplementation(() => {
      throw new Error('held messages folded on main')
    })
    const nativeStop = vi.spyOn(store, 'lastAskToStop').mockImplementation(() => {
      throw new Error('Stop folded on main')
    })
    const read = vi.fn<WindowStoreReader['read']>(async (query) => engine.read(query))
    deps.windowReader = { read, close: async () => {} }
    const look = () => host.workIncidentsForWindow()
    try {
      expect(await look()).toMatchObject({ rows: [{ piece: work.piece }], rowsUnread: 0 })
      record(owner, {
        type: 'message_queued',
        messageId: 'fresh-held',
        text: 'Carry on.',
        kind: 'work',
      })
      expect(await look()).toMatchObject({ rows: [], rowsUnread: 0 })
      record(owner, {
        type: 'message_unqueued',
        messageId: 'fresh-held',
        text: 'Carry on.',
        reason: 'sent',
      })
      expect(await look()).toMatchObject({ rows: [{ piece: work.piece }], rowsUnread: 0 })
      record(owner, { type: 'status', state: 'working' })
      const stale = engine.read({ kind: 'incidents' })
      let release!: () => void
      read.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve(stale)
          }),
      )
      const pending = look()
      // Card 359: a second look while one is in flight joins its read instead of being refused.
      const joined = look()
      record(owner, {
        type: 'message_queued',
        messageId: 'during-read',
        text: 'New words.',
        kind: 'work',
      })
      release()
      expect(await pending).toMatchObject({ rows: [], rowsUnread: 0 })
      expect(await joined).toMatchObject({ rows: [], rowsUnread: 0 })
      expect(read).toHaveBeenCalledTimes(5)
      expect(read.mock.calls.every(([query]) => query.kind === 'incidents')).toBe(true)
      expect(await look()).toMatchObject({ rows: [], rowsUnread: 0 })
      expect(read).toHaveBeenCalledTimes(5)
      expect(nativeHeld).not.toHaveBeenCalled()
      expect(nativeStop).not.toHaveBeenCalled()
    } finally {
      delete deps.windowReader
      engine.close()
      for (const [id, slot] of adopted) slots.set(id, slot)
    }
  })

  async function incidentWindow() {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await host.interrupt(owner, window)
    await cycle()
    ;(host as unknown as { workReconciler: { close(): void } }).workReconciler.close()
    clearInterval(
      (host as unknown as { reconciliationTimer: ReturnType<typeof setInterval> })
        .reconciliationTimer,
    )
    const slots = (host as unknown as { slots: Map<string, unknown> }).slots
    const adopted = new Map(slots)
    slots.clear()
    const engine = new WindowReadEngine(join(userData, 'brobot2.sqlite'))
    const deps = (host as unknown as { deps: RuntimeHostDeps }).deps
    const read = vi.fn<WindowStoreReader['read']>(async (query) => engine.read(query))
    deps.windowReader = { read, close: async () => {} }
    const main = vi.spyOn(host, 'workIncidentsForAPerson')
    return {
      owner,
      work,
      engine,
      read,
      main,
      look: () => host.workIncidentsForWindow(),
      close() {
        delete deps.windowReader
        engine.close()
        for (const [id, slot] of adopted) slots.set(id, slot)
      },
    }
  }

  it('an incident snapshot a writer overtook twice is shown, never read again on main', async () => {
    const fixture = await incidentWindow()
    fixture.read.mockImplementation(async (query) => {
      const result = fixture.engine.read(query)
      record(fixture.owner, { type: 'status', state: 'working' })
      return result
    })
    try {
      expect(await fixture.look()).toMatchObject({ rows: [{ piece: fixture.work.piece }] })
      expect(fixture.read).toHaveBeenCalledTimes(2)
      expect(fixture.main).not.toHaveBeenCalled()
    } finally {
      fixture.close()
    }
  })

  it.each(['failed', 'abandoned', 'unsampled'] as const)(
    'incident worker %s reports failure without repeating its work on main',
    async (failure) => {
      const fixture = await incidentWindow()
      let at = 1000
      vi.spyOn(performance, 'now').mockImplementation(() => at)
      if (failure === 'unsampled') setStampsAvailable(false)
      else
        fixture.read.mockRejectedValue(
          new WindowReadUnavailable(failure === 'failed' ? 'failed' : 'unavailable'),
        )
      try {
        for (at of [1000, 1001, 16000, 30999, 31000, 61000]) {
          await expect(fixture.look()).rejects.toThrow(WindowReadUnavailable)
          record(fixture.owner, {
            type: 'message_queued',
            messageId: `fresh-during-outage-${at}`,
            text: 'Fictional words.',
            kind: 'work',
          })
        }
        expect(fixture.main).not.toHaveBeenCalled()
      } finally {
        fixture.close()
      }
    },
  )

  it('incident worker busy never runs the main fallback', async () => {
    const fixture = await incidentWindow()
    try {
      fixture.read.mockRejectedValueOnce(new WindowReadUnavailable('busy'))
      await expect(fixture.look()).rejects.toThrow(WindowReadUnavailable)
      expect(fixture.main).not.toHaveBeenCalled()
      let release!: () => void
      fixture.read.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve(fixture.engine.read({ kind: 'incidents' }))
          }),
      )
      const first = fixture.look()
      // Card 359: a second look while one is in flight joins its read, and nothing runs on main.
      const joined = fixture.look()
      expect(fixture.main).not.toHaveBeenCalled()
      release()
      expect(await first).toMatchObject({ rows: [{ piece: fixture.work.piece }] })
      expect(await joined).toMatchObject({ rows: [{ piece: fixture.work.piece }] })
      expect(fixture.main).not.toHaveBeenCalled()
      // With every caller slot held, the look waits its turn instead of being refused, and a quit
      // rejects it without reading on main.
      const admitted = (host as unknown as { windowReads: { callers: number } }).windowReads
      admitted.callers = WINDOW_READ_BOUNDS.callers
      const waiting = expect(fixture.look()).rejects.toThrow(WindowReadUnavailable)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(fixture.main).not.toHaveBeenCalled()
      host.recordOpenForQuit()
      await waiting
      expect(fixture.main).not.toHaveBeenCalled()
      admitted.callers = 0
    } finally {
      fixture.close()
    }
  })

  it('incident worker quit refuses a late failure without a main fallback', async () => {
    const fixture = await incidentWindow()
    try {
      let reject!: (error: unknown) => void
      fixture.read.mockImplementationOnce(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail
          }),
      )
      const pending = fixture.look()
      ;(host as unknown as { launches: { closeAdmission(): void } }).launches.closeAdmission()
      reject(new WindowReadUnavailable('failed'))
      await expect(pending).rejects.toThrow(WindowReadUnavailable)
      await expect(fixture.look()).rejects.toThrow(WindowReadUnavailable)
      delete (host as unknown as { deps: RuntimeHostDeps }).deps.windowReader
      await expect(host.workIncidentsForWindow()).rejects.toThrow(WindowReadUnavailable)
      expect(fixture.main).not.toHaveBeenCalled()
    } finally {
      fixture.close()
    }
  })
})
