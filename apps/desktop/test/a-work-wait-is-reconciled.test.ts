import { waitFor } from './lib/f093-host'
import {
  registerOrphanedFailurePlanCase,
  registerProviderFailureFallbackCases,
} from './helpers/provider-failure-fallback-cases'
import { registerTimedWaitDeadlineCase } from './helpers/timed-wait-deadline-case'
import { registerPacedReminderQuitCase } from './helpers/paced-reminder-quit-case'
import { registerTimedWaitWithAPersonRequestCase } from './helpers/timed-wait-with-a-person-request-case'
import { registerLimitCutResumeTimeCase } from './helpers/limit-cut-resume-time-case'
import { registerPendingCutSweepCase } from './helpers/pending-cut-sweep-case'
import { pendingRecoveryOf } from './helpers/pending-recovery-of'
import { registerStaleGiverReminderCase } from './helpers/stale-giver-reminder-case'
import { registerATimedWaitFiresOnceCases } from './helpers/a-timed-wait-fires-once-case'
import { registerReconciliationPersistedReadCases } from './helpers/reconciliation-persisted-read-cases'
import { registerUndeliveredHolderNoticeCase } from './helpers/undelivered-holder-notice-case'
import { registerPersonIncidentAnnouncementCase } from './helpers/person-incident-announcement-case'
import { registerCircularWaitCases } from './helpers/circular-wait-cases'
import { settle, registerPersistedWaitCases } from './helpers/persisted-wait-revision-cases'
import type { WorkReconciliationEvent } from '../src/shared/reconciliation-contracts'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { NO_CUTS_KEPT, turnsTheAppCutIn, type CutRecord } from '../src/main/turns-the-app-cut-file'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import {
  installWorkWaitFixture,
  userData,
  root,
  db,
  store,
  host,
  handles,
  clock,
  build,
  sqlReads,
  setStore,
  setHost,
  setClock,
  setKeepTurnsOpen,
  setFirstLoad,
  setSqlReads,
  currentSqlReads,
  tick,
  window,
  record,
  receipts,
  notices,
  cycle,
  giveToNewWorker,
  create,
  waiting,
  waitContext,
} from './helpers/a-work-wait-fixture'

/**
 * A work wait is reconciled without a window: the quiet pass and its reads, the ordinals a live
 * append takes, the ticks, and a wait on an open piece. One of four files that split what was
 * `a-work-wait-is-reconciled.test.ts`, with the same describe name, so every test keeps its full name.
 */

describe('a work wait is reconciled without a window', () => {
  installWorkWaitFixture()

  registerPersistedWaitCases(waitContext)
  registerPacedReminderQuitCase(waitContext)
  registerTimedWaitDeadlineCase(waitContext)
  registerProviderFailureFallbackCases(waitContext, tick, cycle, (owner) => notices(owner).length)
  registerTimedWaitWithAPersonRequestCase(waitContext)
  registerOrphanedFailurePlanCase(waitContext, tick, cycle)
  registerStaleGiverReminderCase(waitContext)
  registerReconciliationPersistedReadCases(waitContext, tick)
  registerUndeliveredHolderNoticeCase(waitContext, tick)
  registerCircularWaitCases(waitContext)
  registerLimitCutResumeTimeCase(
    waitContext,
    () => clock,
    () => db,
  )
  registerPendingCutSweepCase(
    waitContext,
    () => clock,
    () => db,
  )
  registerPersonIncidentAnnouncementCase(waitContext, tick)
  registerATimedWaitFiresOnceCases({
    ...waitContext,
    keepTurnsOpen: setKeepTurnsOpen,
    closeConversation: (owner: string) => host.close(owner, window),
    record,
  })

  it('a quiet pass reads no names and several notices share one narrow names read', async () => {
    setKeepTurnsOpen(true)
    const reading = host as unknown as {
      workReconciler: { run(): Promise<void> }
      slots: Map<
        string,
        { session: { handle: { machine: { completeTurn(state: 'completed'): void } } } }
      >
    }
    vi.spyOn(host['reconciliation'], 'reconcileWork').mockImplementation(() => {})
    const { owner } = await create()
    const namesRead = vi.spyOn(store, 'reconciliationNames')
    setSqlReads([])
    await reading.workReconciler.run()
    const quietReads = currentSqlReads()
    setSqlReads(null)
    expect(namesRead).not.toHaveBeenCalled()
    expect(quietReads.filter((sql) => sql.includes('s.id AS conversation'))).toEqual([])

    const { sessionId: grace } = await host.createSession(
      { provider: 'claude', profileId: 'fictional-grace', approvalMode: 'auto', cwd: root },
      window,
    )
    expect(await host.setAgentDisplayName('fictional-grace', 'Grace')).not.toBeNull()
    await host.close(grace, window)
    const children: { holder: string; piece: string }[] = []
    for (let n = 0; n < 3; n++) {
      const result = (
        await giveToNewWorker(owner, {
          profile: `fictional-worker-${n}`,
          title: `Fictional piece ${n}`,
          brief: 'Produce a checked result.',
          definition_of_done: 'The result is checked.',
        })
      ).structured as { outcome: string; agent: string; piece: string }
      expect(result.outcome).toBe('ok')
      const holder = result.agent
      await waitFor(() => store.theOpenTurn(holder) !== null, 'the worker turn')
      const asker = n === 2 ? owner : grace
      record(holder, { type: 'work_interrupted', by: 'an-agent', agent: asker })
      reading.slots.get(holder)!.session.handle.machine.completeTurn('completed')
      children.push({ holder, piece: result.piece })
    }
    await waitFor(
      () =>
        children.every(({ holder, piece }) =>
          store
            .piecesOwnedBy(holder)
            .some((one) => one.piece === piece && one.stalledBecause === 'turn_ended'),
        ),
      'the completed turns and their existing asker folds',
    )
    const pieceIds = new Set(children.map((one) => one.piece))
    const pass = host['reconciliation']
      .reconciliationReading()
      .rows.filter((row) => pieceIds.has(row.piece))
    expect(pass).toHaveLength(3)
    expect(namesRead).not.toHaveBeenCalled()
    const lines: string[] = []
    setSqlReads([])
    for (const piece of pass) {
      for (const step of ['holder', 'giver'] as const) {
        lines.push(
          host['reconciliationNotices'].reconciliationWords(piece, {
            type: 'work_reconciliation',
            incident: `fictional-${piece.piece}`,
            piece: piece.piece,
            kind: 'stopped',
            cause: 'turn_ended',
            since: tick(),
            at: tick(),
            step,
            outcome: 'planned',
            target: step === 'holder' ? piece.holder : owner,
            messageId: `fictional-${step}-${piece.piece}`,
          }),
        )
      }
    }
    const composedReads = currentSqlReads()
    setSqlReads(null)
    expect(namesRead).toHaveBeenCalledTimes(1)
    expect(composedReads).toHaveLength(1)
    expect(composedReads[0]).toContain('s.id IN (SELECT value FROM json_each(?))')
    expect(new Set(namesRead.mock.calls[0]![0])).toEqual(
      new Set([owner, grace, ...children.map((one) => one.holder)]),
    )
    expect(lines).toHaveLength(6)
    expect(lines.filter((line) => line.includes('by Grace'))).toHaveLength(4)
    expect(lines.some((line) => line.includes('you asked it to stop'))).toBe(true)
    expect(lines.every((line) => !line.includes('(the owner of'))).toBe(true)

    expect(await host.setAgentDisplayName('fictional-grace', 'Gina')).not.toBeNull()
    const fresh = host['reconciliation']
      .reconciliationReading()
      .rows.find((row) => pieceIds.has(row.piece) && row.stalledBy?.asker === grace)!
    setSqlReads([])
    const renamed = host['reconciliationNotices'].reconciliationWords(fresh, {
      type: 'work_reconciliation',
      incident: 'fictional-renamed',
      piece: fresh.piece,
      kind: 'stopped',
      cause: 'turn_ended',
      since: tick(),
      at: tick(),
      step: 'giver',
      outcome: 'planned',
      target: owner,
      messageId: 'fictional-renamed-message',
    })
    expect(sqlReads).toHaveLength(1)
    setSqlReads(null)
    expect(renamed).toContain('by Gina')
    expect(renamed).not.toContain('Grace')
  })

  it('a working piece with a failed holder receipt names its holder in the giver notice', async () => {
    setKeepTurnsOpen(true)
    const reading = host as unknown as {
      workReconciler: { run(holders?: ReadonlySet<string>): Promise<void> }
    }
    vi.spyOn(host['reconciliation'], 'reconcileWork').mockImplementation(() => {})
    const { owner } = await create()
    const given = (
      await giveToNewWorker(owner, {
        profile: 'fictional-known-holder',
        title: 'Fictional resumed work',
        brief: 'Check the result.',
        definition_of_done: 'A checked result.',
      })
    ).structured as { agent: string; piece: string }
    expect(await host.setAgentDisplayName('fictional-known-holder', 'Bob')).not.toBeNull()
    await waitFor(() => store.theOpenTurn(given.agent) !== null, 'the resumed holder turn')
    record(given.agent, {
      type: 'work_reconciliation',
      incident: 'fictional-existing-incident',
      piece: given.piece,
      kind: 'stopped',
      cause: 'turn_ended',
      since: tick(),
      step: 'holder',
      outcome: 'failed',
      target: given.agent,
      messageId: 'fictional-failed-reminder',
    })
    const namesRead = vi.spyOn(store, 'reconciliationNames')
    const row = host['reconciliation']
      .reconciliationReading()
      .rows.find((one) => one.piece === given.piece)!
    expect(row).toMatchObject({ disposition: 'working', issue: null })
    expect(namesRead).not.toHaveBeenCalled()
    const lines: string[] = []
    const deliveries = vi
      .spyOn(host['reconciliation'], 'deliverReconciliation')
      .mockImplementation(async (piece, receipt) => {
        expect(receipt.step).toBe('giver')
        setSqlReads([])
        lines.push(host['reconciliationNotices'].reconciliationWords(piece, receipt))
        const compositionReads = currentSqlReads()
        setSqlReads(null)
        expect(compositionReads).toHaveLength(1)
        expect(compositionReads[0]).toContain('s.id AS conversation')
        return true
      })
    await reading.workReconciler.run(new Set([given.agent]))
    await settle()
    expect(deliveries).toHaveBeenCalledTimes(1)
    expect(receipts(given.agent, given.piece)).toContainEqual(
      expect.objectContaining({
        step: 'giver',
        target: owner,
        outcome: 'delivered',
      }),
    )
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("Bob didn't settle it after a reminder")
    expect(lines[0]).not.toContain('an agent this app cannot name')
    expect(namesRead).toHaveBeenCalledTimes(1)
    expect(new Set(namesRead.mock.calls[0]![0])).toEqual(new Set([given.agent, owner]))
  })

  async function heldTurnForOrdinalReads() {
    setKeepTurnsOpen(true)
    const { owner } = await create()
    await host.send(owner, 'A fictional held turn.', window)
    await waitFor(() => store.theOpenTurn(owner) !== null, 'the held turn')
    const live = host as unknown as {
      slots: Map<string, { session: { id: string; ordinal: number } }>
      deliver(session: unknown, event: { type: 'assistant_delta'; text: string }): void
    }
    const session = live.slots.get(owner)!.session
    return { owner, live, session }
  }

  it('ordinary live appends allocate without an additional SQL read', async () => {
    const { owner, live, session } = await heldTurnForOrdinalReads()
    const event = { type: 'assistant_delta' as const, text: 'fictional text' }
    const baseline: string[] = []
    for (let n = 0; n < 20; n++) {
      const ordinal = store.nextOrdinal(owner)
      setSqlReads([])
      store.append(owner, ordinal, event, tick())
      baseline.push(...currentSqlReads())
      setSqlReads(null)
    }
    // Account once for the deliberately competing direct store writes above.
    live.deliver(session, event)
    const floors = vi.spyOn(store, 'nextOrdinal')
    setSqlReads([])
    for (let n = 0; n < 20; n++) live.deliver(session, event)
    const actual = currentSqlReads()
    setSqlReads(null)
    expect(floors).not.toHaveBeenCalled()
    expect(actual).toEqual(baseline)
    expect(actual.filter((sql) => /max\(ordinal\)/i.test(sql))).toEqual([])
    expect(store.nextOrdinal(owner)).toBeLessThanOrEqual(session.ordinal)
  })

  it('a rolled-back competing write refreshes once without retaining its ordinal', async () => {
    const { owner, live, session } = await heldTurnForOrdinalReads()
    const next = store.nextOrdinal(owner)
    expect(() =>
      store.atomically(() => {
        store.append(owner, next, { type: 'assistant_delta', text: 'rolled back' }, tick())
        throw new Error('the fictional transaction rolled back')
      }),
    ).toThrow('the fictional transaction rolled back')
    const floors = vi.spyOn(store, 'nextOrdinal')
    live.deliver(session, { type: 'assistant_delta', text: 'kept after rollback' })
    live.deliver(session, { type: 'assistant_delta', text: 'next kept event' })
    expect(floors).toHaveBeenCalledTimes(1)
    expect(store.nextOrdinal(owner)).toBeLessThanOrEqual(session.ordinal)
    expect(
      store
        .events(owner)
        .filter((one) => one.event.type === 'assistant_delta')
        .map((one) => [one.ordinal, one.event]),
    ).toEqual([
      [next, { type: 'assistant_delta', text: 'kept after rollback' }],
      [next + 1, { type: 'assistant_delta', text: 'next kept event' }],
    ])
  })

  it('a receipt from another store cannot steal the holder next event ordinal', async () => {
    setKeepTurnsOpen(true)
    const { owner, work } = await create()
    await host.send(owner, 'A fictional held turn.', window)
    await waitFor(() => store.theOpenTurn(owner) !== null, 'the held turn')
    const originalStore = store
    const otherDb = openDatabase(join(userData, 'brobot2.sqlite'))
    let other: RuntimeHost | undefined
    const engine = host as unknown as {
      slots: Map<string, { session: { ordinal: number } }>
    }
    const paused = vi.spyOn(host['reconciliation'], 'reconcileWork').mockImplementation(() => {})
    const session = engine.slots.get(owner)!.session
    const reserved = session.ordinal
    try {
      setStore(createSessionStore(otherDb, tick))
      setFirstLoad(new Promise(() => {}))
      other = build()
      setStore(originalStore)
      const writer = other['reconciliation']
      const receipt: WorkReconciliationEvent = {
        type: 'work_reconciliation',
        incident: 'fictional-racing-receipt',
        piece: work.piece,
        kind: 'stopped',
        since: tick(),
        step: 'holder',
        outcome: 'planned',
        target: owner,
        messageId: 'fictional-racing-reminder',
      }
      expect(writer.keepReconciliation(owner, receipt)).toBe(true)
      expect(store.nextOrdinal(owner)).toBeGreaterThan(reserved)
      expect(session.ordinal).toBe(reserved)
      ;(
        handles[0] as unknown as { machine: { completeTurn(state: 'completed'): void } }
      ).machine.completeTurn('completed')
      await settle()
      expect(store.nextOrdinal(owner)).toBeLessThanOrEqual(session.ordinal)
      const entries = store.events(owner)
      const reminder = entries.find((one) => one.event.type === 'work_reconciliation')!
      const terminal = entries.find(
        (one) =>
          one.ordinal > reminder.ordinal &&
          one.event.type === 'turn' &&
          one.event.state === 'completed',
      )
      expect(terminal).toBeDefined()
      expect(session.ordinal).toBeGreaterThan(terminal!.ordinal)
      expect(new Set(entries.map((one) => one.ordinal)).size).toBe(entries.length)
    } finally {
      setStore(originalStore)
      setFirstLoad(undefined)
      await other?.closeAll()
      otherDb.close()
      paused.mockRestore()
    }
  })

  it('a reminded turn still running at the next tick is never escalated', async () => {
    const { owner, work } = await create()
    setKeepTurnsOpen(true)
    // Fit the already running provider life as well.
    const handle = handles.at(-1)!
    const machine = (handle as unknown as { machine: { beginTurn(): number | null } }).machine
    handle.send = async () => {
      machine.beginTurn()
    }
    waiting(owner, work.piece)
    await cycle()
    expect(notices(owner)).toHaveLength(1)
    expect(host.workIncidentsForAPerson().rows).toEqual([])
    setClock(clock + 10 * 60_000)
    await cycle()
    expect(notices(owner)).toHaveLength(1)
    expect(receipts(owner, work.piece).some((one) => one.step === 'person')).toBe(false)
    expect(store.reconciliationDelivery(owner, receipts(owner, work.piece)[0]!.messageId!)).toBe(
      'running',
    )
  })

  it('a restart processes a root wait and never repeats a persisted ladder step', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece, { kind: 'agent', piece: 'missing-fictional-piece', label: 'W99.1' })
    await host.closeAll()
    setHost(build())
    await waitFor(() => notices(owner).length === 1, 'startup reminder without a window')
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'startup ladder ending',
    )
    await host.closeAll()
    setHost(build())
    await settle()
    await cycle()
    expect(notices(owner)).toHaveLength(1)
    expect(receipts(owner, work.piece).at(-1)).toMatchObject({ kind: 'wait-target-missing' })
    expect(host.workIncidentsForAPerson().rows).toEqual([])
  })

  it('a person Stop is listed directly without any reminder', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await host.interrupt(owner, window)
    expect(store.lastAskToStop(owner)?.by).toBe('a-person')
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    expect(receipts(owner, work.piece)).toMatchObject([{ step: 'person', outcome: 'listed' }])
    expect(host.workIncidentsForAPerson().rows).toMatchObject([
      { kind: 'wait-needs-classification' },
    ])
    await cycle()
    expect(notices(owner)).toHaveLength(0)
  })

  it('a malformed incident receipt is uncertainty, never permission to send again', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    record(owner, {
      type: 'work_reconciliation',
      piece: work.piece,
      incident: 'torn',
    } as WorkReconciliationEvent)
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    expect(host.workIncidentsForAPerson().rows).toEqual([])
    expect(host.workIncidentsForAPerson().rowsUnread).toBeGreaterThan(0)
  })

  it('a completed queued reminder closes only its own actual turn, not an unrelated later turn', async () => {
    const { owner, work } = await create()
    record(owner, {
      type: 'message_queued',
      messageId: 'fictional-q',
      text: 'notice',
      appNotice: 'a-work-wait-needs-attention',
    })
    expect(store.reconciliationDelivery(owner, 'fictional-q')).toBe('pending')
    record(owner, {
      type: 'message_unqueued',
      messageId: 'fictional-q',
      reason: 'sent',
      text: 'notice',
    })
    // A ledger torn before the corresponding user_turn does not borrow the next person's turn.
    expect(store.reconciliationDelivery(owner, 'fictional-q')).toBe('not-delivered')
    record(owner, { type: 'user_turn', text: 'unrelated person words' })
    expect(store.reconciliationDelivery(owner, 'fictional-q')).toBe('not-delivered')
    expect(receipts(owner, work.piece)).toEqual([])
  })
  it('an open piece target is left alone; its actual close makes that same wait actionable', async () => {
    const { owner, work } = await create()
    const tools = agentToolsFor(host, owner)
    const call = async (name: string, input: Record<string, unknown>) => {
      const answer = await tools.tools.find((one) => one.name === name)!.call(input)
      const value = answer.structured as Record<string, unknown>
      expect(value).toMatchObject({ outcome: 'ok' })
      return value
    }
    await call('create_agent', { profile_slug: 'fictional-worker' })
    const child = await call('give_work', {
      profile: 'fictional-worker',
      to: 'new',
      conversation_title: 'Fictional child',
      title: 'Fictional child',
      brief: 'Keep this open.',
      definition_of_done: 'A checked result.',
    })
    await settle()
    const before = notices(owner).length
    waiting(owner, work.piece, { kind: 'agent', piece: child.piece, label: child.label })
    await cycle()
    expect(notices(owner)).toHaveLength(before)
    expect(receipts(owner, work.piece)).toEqual([])
    await call('update_work', { piece: child.piece, close: true })
    await cycle()
    expect(notices(owner)).toHaveLength(before + 1)
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'closed target escalation',
    )
    // The holder was told; the wait is its to settle, so a person is shown nothing.
    expect(receipts(owner, work.piece).at(-1)).toMatchObject({ kind: 'wait-target-ended' })
    expect(host.workIncidentsForAPerson().rows).toEqual([])
  })

  it.each([
    { kind: 'person', request: 'missing-person-request' },
    { kind: 'agent', request: 'missing-agent-request' },
    { kind: 'event', job: 'missing-job' },
    { kind: 'event', background: 'missing-background' },
  ])('a missing target is found from its recorded wait: %j', async (on) => {
    const { owner, work } = await create()
    waiting(owner, work.piece, on)
    await cycle()
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'missing target reminder ending',
    )
    expect(notices(owner)).toHaveLength(1)
    expect(receipts(owner, work.piece).at(-1)).toMatchObject({ kind: 'wait-target-missing' })
    expect(host.workIncidentsForAPerson().rows).toEqual([])
  })

  it.each([
    ['limit', 'usage-limit', 1_800_000_500_000],
    ['program', 'program', null],
    ['quit', 'app-restart', null],
    ['crash', 'app-restart', null],
  ] as const)(
    'a saved %s cut has a pending recovery with the agreed metadata',
    async (kind, because, resumesAt) => {
      const { owner, work } = await create()
      record(owner, { type: 'user_turn', text: 'Fictional work underway', drives: work.piece })
      const turn = store.theNewestTurn(owner)!
      await host.closeAll()
      const cut: CutRecord = {
        turn,
        generation: store.theActiveGeneration(owner),
        kind,
        cutAt: clock,
        at: clock,
        provider: 'claude',
        profile: DEFAULT_PROFILE_ID,
        expected: null,
        noticeId: 'fictional-cut-notice',
        aPersonStartedIt: false,
        state: 'pending',
        ...(resumesAt === null ? {} : { resetsAt: resumesAt }),
      }
      turnsTheAppCutIn(db).write({ ...NO_CUTS_KEPT, cuts: { [owner]: cut } })
      setHost(build())
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      record(owner, {
        type: 'work_reconciliation',
        incident: 'already-listed',
        piece: work.piece,
        kind: 'stopped',
        since: clock,
        step: 'person',
        outcome: 'listed',
      })
      // The app knows it picks the turn up again; a person has nothing to do, so is shown nothing.
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      expect(pendingRecoveryOf(host, work.piece)).toMatchObject({
        kind: 'recovery-pending',
        recovery: { because, resumesAt },
      })
      await cycle()
      expect(notices(owner)).toHaveLength(0)
    },
  )

  /** The cut the app keeps of this turn, ended or not, as a new life reads it. */
  const keepACut = (owner: string, turn: string, state: CutRecord['state']): void => {
    const cut: CutRecord = {
      turn,
      generation: store.theActiveGeneration(owner),
      kind: 'program',
      cutAt: clock,
      at: clock,
      provider: 'claude',
      profile: DEFAULT_PROFILE_ID,
      expected: null,
      noticeId: 'fictional-cut-notice',
      aPersonStartedIt: false,
      state,
    }
    turnsTheAppCutIn(db).write({ ...NO_CUTS_KEPT, cuts: { [owner]: cut } })
  }

  it.each([
    ['start-failed', false, 'recovery-failed', 'program'],
    ['account-not-known', false, 'recovery-declined', 'program'],
    // The app lets held words go itself, as at a quit: somebody still has to look.
    ['stopped', false, 'recovery-declined', 'program'],
    ['stopped', true, 'stopped', undefined],
  ] as const)(
    'a saved recovery ending %s, after a person’s stop: %s, is listed as %s, without a second recovery wake',
    async (ended, aPersonStopped, listed, because) => {
      const { owner, work } = await create()
      record(owner, { type: 'user_turn', text: 'Fictional cut work', drives: work.piece })
      const turn = store.theNewestTurn(owner)!
      if (aPersonStopped) record(owner, { type: 'work_interrupted', by: 'a-person' })
      await host.closeAll()
      keepACut(owner, turn, { ended })
      setHost(build())
      await cycle()
      const rows = host.workIncidentsForAPerson().rows
      expect(rows).toMatchObject([{ piece: work.piece, kind: listed }])
      expect(rows.map((one) => one.recovery?.because)).toEqual([because])
      expect(notices(owner)).toHaveLength(0)
      await cycle()
      expect(receipts(owner, work.piece).filter((one) => one.step === 'person')).toHaveLength(1)
    },
  )

  it.each([
    ['nothing has reached it since', false, null],
    // As at a quit during a pause, after it went on for an agent: that line is not the person’s.
    ['words have reached it since', true, { kind: 'recovery-declined' }],
  ] as const)('a cut of work an agent gave, after a person’s stop, where %s', async (_, ...row) => {
    const [wordsSince, recovery] = row
    setKeepTurnsOpen(true)
    const { owner } = await create()
    const given = (
      await giveToNewWorker(owner, {
        profile: 'fictional-stopped-worker',
        title: 'Fictional stopped work',
        brief: 'Check the result.',
        definition_of_done: 'A checked result.',
      })
    ).structured as { agent: string; piece: string }
    await waitFor(() => store.theOpenTurn(given.agent) !== null, 'the worker turn')
    record(given.agent, { type: 'work_interrupted', by: 'a-person' })
    // Another agent's words: a person's own would end the stop for every reader.
    if (wordsSince)
      record(given.agent, {
        type: 'user_turn',
        text: 'And this too',
        drives: given.piece,
        attribution: 'app_authored',
        relayedFrom: owner,
      })
    const turn = store.theNewestTurn(given.agent)!
    await host.closeAll()
    keepACut(given.agent, turn, { ended: 'stopped' })
    setHost(build())
    // `null` is read and found to be no recovery: `undefined` would say it was never asked.
    const found = pendingRecoveryOf(host, given.piece)
    expect(found).toEqual(recovery === null ? null : expect.objectContaining(recovery))
  })
})
