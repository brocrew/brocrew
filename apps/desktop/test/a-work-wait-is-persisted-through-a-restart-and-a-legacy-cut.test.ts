import { waitFor } from './lib/f093-host'
import { settle } from './helpers/persisted-wait-revision-cases'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { Reconciliation } from '../src/main/runtime/host-split/reconciliation'
import {
  installWorkWaitFixture,
  root,
  db,
  store,
  host,
  handles,
  clock,
  build,
  setHost,
  setClock,
  setFreezeClock,
  setKeepTurnsOpen,
  setFailResume,
  setStartGap,
  tick,
  window,
  record,
  receipts,
  captureLegacyCut,
  notices,
  cycle,
  giveToNewWorker,
  create,
  waiting,
} from './helpers/a-work-wait-fixture'

/**
 * A work wait is reconciled without a window: the persisted sign-in recovery, the legacy cut, held and
 * retracted reminders, archived holders and person waits. The second of four files that split
 * `a-work-wait-is-reconciled.test.ts`, with the same describe name.
 */

describe('a work wait is reconciled without a window', () => {
  installWorkWaitFixture()

  it('a persisted sign-in recovery that lost its reopen at restart reads failed with null resume time', async () => {
    const { owner, work } = await create()
    record(owner, { type: 'user_turn', text: 'Fictional sign-in cut work', drives: work.piece })
    const turn = store.theNewestTurn(owner)!
    record(owner, {
      type: 'work_recovery',
      turn,
      pieces: [work.piece],
      since: clock,
      phase: 'pending',
    })
    await host.closeAll()
    setHost(build())
    await cycle()
    expect(host.workIncidentsForAPerson().rows).toMatchObject([
      {
        piece: work.piece,
        kind: 'recovery-failed',
        recovery: { because: 'sign-in', resumesAt: null },
      },
    ])
    expect(notices(owner)).toHaveLength(0)
  })

  it.each([
    'holder-waits',
    'giver-closes',
    'person',
    'turn-ended-holder-waits',
    'turn-ended-person',
    'turn-ended-failed',
    'turn-ended-person-with-history',
    'turn-ended-person-with-rollback-history',
    'turn-ended-person-with-tied-history',
  ] as const)('the actual holder → giver → person receipts end at %s', async (outcome) => {
    setKeepTurnsOpen(true)
    const { owner } = await create()
    const call = async (caller: string, name: string, args: Record<string, unknown>) => {
      const tool = agentToolsFor(host, caller).tools.find((one) => one.name === name)!
      const result = (await tool.call(args)).structured as Record<string, unknown>
      expect(result).toMatchObject({ outcome: 'ok' })
      return result
    }
    await call(owner, 'create_agent', { profile_slug: 'fictional-worker' })
    const child = await call(owner, 'give_work', {
      profile: 'fictional-worker',
      to: 'new',
      conversation_title: 'Fictional owned work',
      title: 'Fictional owned work',
      brief: 'Produce a checked result.',
      definition_of_done: 'The result is checked.',
    })
    const holder = child.agent as string
    const piece = child.piece as string
    const ordinary = outcome.startsWith('turn-ended-')
    const resolution = outcome.replace('turn-ended-', '').replace(/-with.*history$/, '')
    if (resolution === 'failed') {
      const admission = host['reconciliationNotices']
      const mayWake = admission.reconciliationMayWake.bind(admission)
      vi.spyOn(admission, 'reconciliationMayWake').mockImplementation(
        (target) => target !== holder && mayWake(target),
      )
    }
    const finish = (at: number) =>
      (
        handles[at] as unknown as {
          machine: { completeTurn(state: 'completed' | 'interrupted'): void }
        }
      ).machine.completeTurn('completed')
    await waitFor(() => store.theOpenTurn(holder) !== null, 'the original brief turn')
    const historical = outcome.includes('history')
    let previousReceiptAt: number | null = null
    if (historical) {
      // An already-recorded pre-upgrade notice, before this host's first reconciliation.
      const engine = host['reconciliation']
      const paused = vi.spyOn(engine, 'reconcileWork').mockImplementation(() => {})
      try {
        finish(1)
        await waitFor(
          () => store.piecesOwnedBy(holder)[0]?.stalledBecause === 'turn_ended',
          'the old ordinary ending',
        )
        record(owner, { type: 'work_stall_told', piece, cause: 'turn_ended', how: 'pushed' })
      } finally {
        paused.mockRestore()
      }
      captureLegacyCut()
      previousReceiptAt = store
        .events(owner)
        .filter((row) => row.event.type === 'work_stall_told')
        .at(-1)!.at
      expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(true)
      await cycle()
      await cycle()
      expect(notices(holder)).toHaveLength(0)
      if (outcome.includes('rollback')) setClock(clock - 1_000_000)
      if (outcome.includes('tied')) {
        setClock(previousReceiptAt!)
        setFreezeClock(true)
      }
      await call(owner, 'message_agent', {
        agent: holder,
        piece,
        kind: 'follow-up',
        text: 'Resume this fictional piece.',
      })
      await waitFor(() => store.theOpenTurn(holder) !== null, 'the resumed piece turn')
      expect(store.piecesOwnedBy(holder)[0]!.state).toBe('working')
    }
    if (!ordinary) waiting(holder, piece)
    else
      record(holder, {
        type: 'assistant_message',
        text: 'Which fictional opening would you like to practise?',
      })
    const engine = host['reconciliation']
    const paused = ordinary ? vi.spyOn(engine, 'reconcileWork').mockImplementation(() => {}) : null
    finish(1)
    if (ordinary) {
      try {
        await waitFor(() => store.theOpenTurn(holder) === null, 'the original ordinary ending')
        expect(
          store.events(owner).filter((row) => row.event.type === 'work_stall_told'),
        ).toHaveLength(historical ? 1 : 0)
        if (outcome.includes('rollback'))
          expect(store.piecesOwnedBy(holder)[0]!.stalledAt).toBeLessThan(previousReceiptAt!)
        if (outcome.includes('tied'))
          expect(store.piecesOwnedBy(holder)[0]!.stalledAt).toBe(previousReceiptAt)
        expect(engine.reconciliationReading(piece).rows[0]?.issue).toMatchObject({
          cause: 'turn_ended',
        })
      } finally {
        paused?.mockRestore()
      }
      await cycle()
      expect(
        store.events(owner).filter((one) => one.event.type === 'work_stall_told'),
      ).toHaveLength(historical ? 1 : 0)
    }
    await waitFor(
      () =>
        receipts(holder, piece).some(
          (one) =>
            one.step === 'holder' &&
            one.outcome === (resolution === 'failed' ? 'failed' : 'delivered'),
        ),
      'holder reminder',
    )
    if (resolution !== 'failed')
      await waitFor(
        () =>
          store.reconciliationDelivery(holder, receipts(holder, piece)[0]!.messageId!) ===
          'running',
        'actual reminded holder turn',
      )
    if (resolution !== 'failed') {
      const label = store.workById(piece)!.label
      expect(notices(holder)[0]!.event).toMatchObject({
        text: ordinary
          ? `${label} needs attention: its turn ended with this work still open. If your last message already gave the finished result, hand it back now with reply_to_parent and don't repeat it. A question asked in chat is not tracked. Use ask_question for a question, request_action for an action the person must take, or update_work with on to record what it waits on. Otherwise carry on with it or finish it.`
          : `${label} needs attention: its wait names nothing that ends it. If your last message already gave the finished result, hand it back now with reply_to_parent and don't repeat it. Carry on with it, finish it, or say what it waits on with update_work (on).`,
      })
    }
    if (ordinary) {
      expect(
        store.events(owner).filter((one) => one.event.type === 'work_stall_told'),
      ).toHaveLength(historical ? 1 : 0)
      expect(host.stalledWorkForAPerson().rows.some((one) => one.piece === piece)).toBe(false)
      if (resolution !== 'failed') {
        expect(notices(holder)[0]!.event).toMatchObject({
          text: expect.not.stringContaining('Which fictional opening'),
        })
        await cycle()
        expect(notices(holder)).toHaveLength(1)
      }
    }
    if (resolution !== 'failed') expect(notices(owner)).toHaveLength(0)
    if (resolution === 'holder-waits') {
      await call(holder, 'update_work', {
        piece,
        status: 'waiting until tomorrow',
        on: { time: new Date(clock + 3_600_000).toISOString() },
      })
      finish(1)
      await cycle()
      expect(receipts(holder, piece).at(-1)?.step).toBe('resolved')
      expect(notices(owner)).toHaveLength(0)
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      if (ordinary) {
        await host.closeAll()
        setHost(build())
        await settle()
        await cycle()
        expect(notices(owner)).toHaveLength(0)
        expect(notices(holder)).toHaveLength(1)
        expect(host.workIncidentsForAPerson().rows).toEqual([])
      }
      return
    }
    if (resolution !== 'failed') finish(1)
    await waitFor(
      () =>
        receipts(holder, piece).some((one) => one.step === 'giver' && one.outcome === 'delivered'),
      'giver notice',
    )
    const giver = receipts(holder, piece).find((one) => one.step === 'giver')!
    await waitFor(
      () => store.reconciliationDelivery(owner, giver.messageId!) === 'running',
      'actual giver turn',
    )
    expect(host.workIncidentsForAPerson().rows).toEqual([])
    if (resolution === 'giver-closes') await call(owner, 'update_work', { piece, close: true })
    finish(0)
    await cycle()
    if (resolution === 'giver-closes') {
      expect(receipts(holder, piece).at(-1)?.step).toBe('giver')
      expect(host.workIncidentsForAPerson().rows).toEqual([])
    } else {
      expect(receipts(holder, piece).at(-1)?.step).toBe('person')
      // Its giver is an agent, so the last step lists nothing for a person to do.
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      expect(
        receipts(holder, piece)
          .filter((one) => one.step === 'holder')
          .at(-1)?.outcome,
      ).toBe(resolution === 'failed' ? 'failed' : 'delivered')
      expect(
        receipts(holder, piece)
          .filter((one) => one.step === 'giver')
          .at(-1)?.outcome,
      ).toBe('delivered')
    }
    await cycle()
    expect(notices(holder)).toHaveLength(resolution === 'failed' ? 0 : 1)
    expect(notices(owner)).toHaveLength(1)
    if (ordinary) {
      await host.closeAll()
      setHost(build())
      await settle()
      await cycle()
      await cycle()
      expect(notices(holder)).toHaveLength(resolution === 'failed' ? 0 : 1)
      expect(notices(owner)).toHaveLength(1)
      expect(
        store.events(owner).filter((one) => one.event.type === 'work_stall_told'),
      ).toHaveLength(historical ? 1 : 0)
    }
  })

  const afterLegacyTurnWithoutReconciliation = async (
    holder: string,
    recordLegacyFacts: (engine: Reconciliation) => Promise<void>,
  ) => {
    await waitFor(() => store.theOpenTurn(holder) !== null, 'the old holder turn')
    const engine = host['reconciliation']
    const paused = vi.spyOn(engine, 'reconcileWork').mockImplementation(() => {})
    try {
      const handle = handles[1] as unknown as {
        machine: { completeTurn(state: 'completed'): void }
      }
      handle.machine.completeTurn('completed')
      await waitFor(() => store.theOpenTurn(holder) === null, 'the old ordinary ending')
      await recordLegacyFacts(engine)
    } finally {
      paused.mockRestore()
    }
  }

  it.each([1, 2])(
    'a legacy receipt in replacement giver 1 survives a %s-hop lineage and restart',
    async (hops) => {
      setKeepTurnsOpen(true)
      const { owner } = await create()
      const given = (
        await giveToNewWorker(owner, {
          profile: 'fictional-lineage-worker',
          title: 'Fictional legacy work',
          brief: 'Check the result.',
          definition_of_done: 'A checked result.',
        })
      ).structured as { agent: string; piece: string }
      const { agent: holder, piece } = given
      await afterLegacyTurnWithoutReconciliation(holder, async () => {
        let previous = owner
        for (let hop = 1; hop <= hops; hop++) {
          const { sessionId: next } = await host.createSession(
            {
              provider: 'claude',
              profileId: `fictional-replacement-${hop}`,
              approvalMode: 'auto',
              cwd: root,
            },
            window,
          )
          record(previous, { type: 'replaced_by', sessionId: next })
          record(next, { type: 'replaces', sessionId: previous })
          if (hop === 1)
            record(next, { type: 'work_stall_told', piece, cause: 'turn_ended', how: 'pushed' })
          previous = next
        }
        captureLegacyCut()
      })
      expect(store.workById(piece)?.givenBy).toBe(owner)
      expect(store.workReportedTo(owner).has(piece)).toBe(false)
      expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(true)
      await cycle()
      await cycle()
      expect(receipts(holder, piece)).toEqual([])
      expect(notices(holder)).toHaveLength(0)
      await host.closeAll()
      setHost(build())
      await cycle()
      await cycle()
      expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(true)
      expect(receipts(holder, piece)).toEqual([])
      expect(notices(holder)).toHaveLength(0)
      expect(store.reconciliationOwners().flatMap((id) => notices(id))).toEqual([])
    },
  )

  const giveLegacyHolderWork = async (owner: string, profile: string, title: string) => {
    const given = await giveToNewWorker(owner, {
      profile,
      title,
      brief: 'Check the result.',
      definition_of_done: 'A checked result.',
    })
    return given.structured as { agent: string; piece: string }
  }

  it('still reminds a holder about old open work that the giver already heard about', async () => {
    setKeepTurnsOpen(true)
    const { owner } = await create()
    const { agent: holder, piece } = await giveLegacyHolderWork(
      owner,
      'fictional-old-work-holder',
      'Fictional work still open',
    )
    await afterLegacyTurnWithoutReconciliation(holder, async () => {
      record(owner, { type: 'work_stall_told', piece, cause: 'turn_ended', how: 'pushed' })
      captureLegacyCut()
    })

    await cycle()
    await cycle()
    expect(notices(holder)).toHaveLength(1)
    expect(receipts(holder, piece).at(-1)).toMatchObject({ step: 'holder' })
  })

  it.each(['receipt-giver', 'later-giver'] as const)(
    'an incomplete legacy giver read in the %s still reminds the holder',
    async (where) => {
      setKeepTurnsOpen(true)
      const { owner } = await create()
      const { agent: holder, piece } = await giveLegacyHolderWork(
        owner,
        'fictional-incomplete-proof-worker',
        'Fictional legacy work',
      )
      await afterLegacyTurnWithoutReconciliation(holder, async (engine) => {
        const receiptGiver = await host.createSession(
          {
            provider: 'claude',
            profileId: 'fictional-receipt-giver',
            approvalMode: 'auto',
            cwd: root,
          },
          window,
        )
        record(owner, { type: 'replaced_by', sessionId: receiptGiver.sessionId })
        record(receiptGiver.sessionId, { type: 'replaces', sessionId: owner })
        const held = (giver: string, messageId: string) => {
          record(giver, {
            type: 'message_queued',
            messageId,
            text: 'Fictional notice.',
            kind: 'notice',
          })
          record(giver, {
            type: 'work_stall_told',
            piece,
            cause: 'turn_ended',
            how: 'pushed',
            messageId,
          })
        }
        held(receiptGiver.sessionId, 'fictional-standing-receipt')
        let unreadGiver = receiptGiver.sessionId
        if (where === 'later-giver') {
          const next = await host.createSession(
            {
              provider: 'claude',
              profileId: 'fictional-unread-giver',
              approvalMode: 'auto',
              cwd: root,
            },
            window,
          )
          record(receiptGiver.sessionId, { type: 'replaced_by', sessionId: next.sessionId })
          record(next.sessionId, { type: 'replaces', sessionId: receiptGiver.sessionId })
          unreadGiver = next.sessionId
          held(unreadGiver, 'fictional-torn-receipt')
        }
        const messageId =
          where === 'later-giver' ? 'fictional-torn-receipt' : 'fictional-standing-receipt'
        const ordinal = store.nextOrdinal(unreadGiver)
        record(unreadGiver, {
          type: 'message_unqueued',
          messageId,
          reason: 'abandoned',
          text: 'Fictional notice.',
        })
        captureLegacyCut()
        expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(
          where === 'later-giver',
        )
        db.prepare('UPDATE events SET payload = ? WHERE session_id = ? AND ordinal = ?').run(
          '{',
          unreadGiver,
          ordinal,
        )
        record(unreadGiver, {
          type: 'work_stall_told',
          piece: 'fictional-other-piece',
          cause: 'turn_ended',
          how: 'pushed',
        })
        expect(store.workReportedTo(receiptGiver.sessionId).has(piece)).toBe(true)
        expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(false)
        expect(engine.reconciliationReading(piece).rows[0]?.issue).toMatchObject({
          cause: 'turn_ended',
        })
      })
      await cycle()
      expect([...new Set(receipts(holder, piece).map((one) => one.step))]).toEqual(['holder'])
      expect(notices(holder)).toHaveLength(1)
      expect(store.reconciliationDelivery(holder, receipts(holder, piece)[0]!.messageId!)).toBe(
        'running',
      )
      await cycle()
      expect(notices(holder)).toHaveLength(1)
    },
  )

  it('a generation rebuilt after the legacy cut rejects old proof and reminds its next stalled turn', async () => {
    setKeepTurnsOpen(true)
    const { owner } = await create()
    const { agent: holder, piece } = await giveLegacyHolderWork(
      owner,
      'fictional-rebuilt-worker',
      'Fictional rebuilt work',
    )
    await afterLegacyTurnWithoutReconciliation(holder, async () => {
      record(owner, { type: 'work_stall_told', piece, cause: 'turn_ended', how: 'pushed' })
      captureLegacyCut()
      expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(true)
    })
    await host.closeAll()
    const oldGeneration = store.theActiveGeneration(holder)
    const source = store
      .events(holder)
      .filter((one) =>
        ['message_queued', 'work_given', 'user_turn', 'message_unqueued', 'turn'].includes(
          one.event.type,
        ),
      )
    const generation = store.beginGeneration(holder)
    expect(generation).not.toBe(oldGeneration)
    const entries = source.map((one, ordinal) => ({ ordinal, event: one.event, at: tick() }))
    const cut = db
      .prepare('SELECT generation, through_ordinal FROM work_legacy_stall_cut WHERE session_id = ?')
      .get(holder) as { generation: number; through_ordinal: number }
    expect(cut.generation).toBe(oldGeneration)
    expect(entries.at(-1)!.ordinal).toBeLessThanOrEqual(cut.through_ordinal)
    store.appendGeneration(holder, generation, entries)
    expect(
      store.promoteGeneration(holder, generation, {
        normalizerVersion: 1,
        derivedThrough: entries.length,
      }),
    ).toBe(true)
    expect(store.piecesOwnedBy(holder)).toMatchObject([
      { piece, state: 'stalled', stalledBecause: 'turn_ended' },
    ])
    expect(store.workReportedTo(owner).has(piece)).toBe(true)
    expect(store.legacyOrdinaryStallWasReported(holder, piece, owner)).toBe(false)
    setHost(build())
    await cycle()
    expect([...new Set(receipts(holder, piece).map((one) => one.step))]).toEqual(['holder'])
    expect(notices(holder)).toHaveLength(1)
    expect(notices(owner)).toHaveLength(0)
    await cycle()
    expect(notices(holder)).toHaveLength(1)
  })

  it('a reminder held at admission is retracted if a valid wait arrives before handover', async () => {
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
      expect(notices(owner)).toHaveLength(1)
      waiting(owner, work.piece, { kind: 'time', at: clock + 3_600_000 })
    } finally {
      release()
    }
    await cycle()
    expect(
      store
        .messagesWaitingIn(owner)
        .filter((one) => one.authorship.appNotice === 'a-work-wait-needs-attention'),
    ).toEqual([])
    expect(
      store
        .events(owner)
        .filter(
          (one) =>
            one.event.type === 'user_turn' && one.event.appNotice === 'a-work-wait-needs-attention',
        ),
    ).toEqual([])
    expect(receipts(owner, work.piece).at(-1)?.step).toBe('resolved')
    expect(host.workIncidentsForAPerson().rows).toEqual([])
  })

  it('a failed provider start removes its exact held reminder instead of leaving it for an unrelated reopen', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await host.closeAll()
    setHost(build())
    setFailResume(true)
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'failed start ladder',
    )
    expect(notices(owner)).toHaveLength(1)
    expect(
      store
        .messagesWaitingIn(owner)
        .filter((one) => one.authorship.appNotice === 'a-work-wait-needs-attention'),
    ).toEqual([])
    expect(host.workIncidentsForAPerson().rows).toMatchObject([
      { piece: work.piece, kind: 'notice-not-delivered' },
    ])
  })

  it('two already running holders take their reminders without the provider-start pacing gap', async () => {
    await host.closeAll()
    setStartGap(5_000)
    setHost(build())
    const a = await create()
    const b = await create()
    waiting(a.owner, a.work.piece)
    waiting(b.owner, b.work.piece)
    await cycle()
    await waitFor(
      () =>
        [a, b].every(({ owner, work }) =>
          receipts(owner, work.piece).some(
            (one) => one.step === 'holder' && one.outcome === 'delivered',
          ),
        ),
      'both live reminders without a new start',
    )
    expect(handles).toHaveLength(2)
    expect(notices(a.owner)).toHaveLength(1)
    expect(notices(b.owner)).toHaveLength(1)
  })

  it('an archived holder stays outside the visible incident list and is never woken', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    expect(await host.archiveConversation(owner)).toMatchObject({ done: true })
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    expect(host.workIncidentsForAPerson().rows).toEqual([])
  })

  it('an unread root line is unavailable, without claiming there are no incidents', async () => {
    const { owner, work } = await create()
    record(owner, {
      type: 'work_status_set',
      piece: work.piece,
      line: 5,
      by: owner,
      waiting: true,
    } as unknown as TranscriptEvent)
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    expect(host.workIncidentsForAPerson().rows).toEqual([])
    expect(host.workIncidentsForAPerson().ledgersSkipped).toBeGreaterThan(0)
  })

  it('a root waiting on an actual person request is not woken by its older expired status line', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece, { kind: 'time', at: clock - 1 })
    const tool = agentToolsFor(host, owner).tools.find((one) => one.name === 'ask_question')!
    const result = (
      await tool.call({
        piece: work.label,
        who_answers: 'a-person',
        question: 'Which fictional file comes first?',
      })
    ).structured as Record<string, unknown>
    expect(result).toMatchObject({ outcome: 'ok' })
    expect(host.questionsForAPerson().rows.map((one) => one.request.requestId)).toContain(
      result.question,
    )
    await cycle()
    expect(notices(owner)).toHaveLength(0)
    expect(receipts(owner, work.piece)).toEqual([])
    expect(host.workIncidentsForAPerson().rows).toEqual([])
  })

  it('an open to-do is a valid person wait; its answer ends that target exactly once', async () => {
    const { owner, work } = await create()
    const tools = agentToolsFor(host, owner).tools
    const asked = (
      await tools
        .find((one) => one.name === 'request_action')!
        .call({
          piece: work.label,
          action: 'Check the fictional result.',
        })
    ).structured as Record<string, unknown>
    expect(asked).toMatchObject({ outcome: 'ok' })
    const request = asked.question as string
    const status = await tools
      .find((one) => one.name === 'update_work')!
      .call({
        piece: work.label,
        status: 'Waiting for the check',
        on: { person: request },
      })
    expect(status.structured).toMatchObject({ outcome: 'ok' })
    await cycle()
    expect(notices(owner)).toEqual([])
    expect(receipts(owner, work.piece)).toEqual([])
    expect(await host.answerAction(owner, request, true, null, window)).toEqual({
      outcome: 'taken',
    })
    await settle()
    await cycle()
    await waitFor(
      () => receipts(owner, work.piece).some((one) => one.step === 'person'),
      'the answered to-do wait',
    )
    expect(notices(owner)).toHaveLength(1)
    // A wait on something that ended is its holder's to settle, so no row is listed for a person.
    expect(receipts(owner, work.piece).at(-1)).toMatchObject({ kind: 'wait-target-ended' })
    expect(host.workIncidentsForAPerson().rows).toEqual([])
    await cycle()
    expect(notices(owner)).toHaveLength(1)
  })

  it('a listed incident is hidden while its holder resumes actual work', async () => {
    const { owner, work } = await create()
    waiting(owner, work.piece)
    await cycle()
    // A wait that names nothing is its holder's; the app's failed recovery is a person's to look at.
    const revision = store.rootLines(work.piece)?.statusLine?.revision
    record(owner, {
      type: 'work_reconciliation',
      incident: 'fictional-incident-that-reached-the-person',
      piece: work.piece,
      kind: 'recovery-failed',
      since: tick(),
      waitKey: `${owner}:${store.theActiveGeneration(owner)}:${revision}`,
      step: 'person',
      outcome: 'listed',
    })
    expect(host.workIncidentsForAPerson().rows).toHaveLength(1)
    const machine = (handles.at(-1)! as unknown as { machine: { beginTurn(): number | null } })
      .machine
    handles.at(-1)!.send = async () => {
      machine.beginTurn()
    }
    await host.send(owner, 'Carry on with the fictional work.', window)
    await waitFor(() => store.theOpenTurn(owner) !== null, 'the new working turn')
    await cycle()
    expect(host.workIncidentsForAPerson().rows).toEqual([])
    expect(notices(owner)).toHaveLength(1)
  })
})
