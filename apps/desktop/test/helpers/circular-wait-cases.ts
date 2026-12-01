import { expect, it } from 'vitest'
import type { SessionStore } from '../../src/main/db/session-store'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { ReconciliationReceipt } from '../../src/shared/reconciliation-contracts'
import { incidentSays } from '../../src/renderer/src/lib/work-waits'
import { waitFor } from '../lib/f093-host'

interface CircleContext {
  host(): RuntimeHost
  replaceHost(value: RuntimeHost): void
  build(): RuntimeHost
  keepTurnsOpen(): void
  create(): Promise<{ owner: string; work: { piece: string; label: string } }>
  waiting(owner: string, piece: string, on?: Record<string, unknown>): void
  store(): SessionStore
  now(): number
  cycle(): Promise<void>
  notices(owner: string): readonly { event: TranscriptEvent }[]
  receipts(owner: string, piece: string): readonly ReconciliationReceipt[]
}

/** W7's words for an agent whose piece and another wait on each other (card 589, 27 Nov). */
const toldOfTheCircle = (label: string, other: string) =>
  `${label} needs attention: This and ${other} wait on each other. If your last message already gave the finished result, hand it back now with reply_to_parent and don't repeat it. Carry on with it, finish it, or say what it waits on with update_work (on).`

const said = (rows: readonly { event: TranscriptEvent }[]) =>
  rows.map((one) => (one.event as { readonly text?: string }).text)

/** Card 589: the work check finds pieces that wait on each other, on its existing ladder. */
export function registerCircularWaitCases(context: CircleContext): void {
  const { host, create, waiting, store, cycle, notices, receipts } = context
  /** The full sweep a host makes on its own once it is up: it may find a circle before `cycle`. */
  const launchSweep = () => {
    const up = host() as unknown as {
      reconciliationTimer?: unknown
      initialReconciliation?: Promise<void>
      workReconciler?: { currentPass(): Promise<void> | null }
    }
    return waitFor(
      () =>
        up.reconciliationTimer != null &&
        up.initialReconciliation === undefined &&
        up.workReconciler?.currentPass() === null,
      'the sweep after launch',
    )
  }
  const onEachOther = async () => {
    const a = await create()
    const b = await create()
    await launchSweep()
    waiting(a.owner, a.work.piece, { kind: 'agent', piece: b.work.piece, label: b.work.label })
    waiting(b.owner, b.work.piece, { kind: 'agent', piece: a.work.piece, label: a.work.label })
    return { a, b }
  }

  it('589 · two conversations waiting on each other are told from the run after the sweep that found it', async () => {
    const { a, b } = await onEachOther()
    await cycle()
    expect(notices(a.owner)).toHaveLength(0)
    expect(notices(b.owner)).toHaveLength(0)
    await cycle()
    expect(said(notices(a.owner))).toEqual([toldOfTheCircle(a.work.label, b.work.label)])
    expect(said(notices(b.owner))).toEqual([toldOfTheCircle(b.work.label, a.work.label)])
    // ⚑ The reminded turns end, and the next full sweep, the only one that judges a circle, lists it.
    const reminded = (owner: string, piece: string) => {
      const told = receipts(owner, piece).find((one) => one.step === 'holder')
      return (
        told?.messageId !== undefined &&
        store().reconciliationDelivery(owner, told.messageId) === 'turn-ended'
      )
    }
    await waitFor(
      () => reminded(a.owner, a.work.piece) && reminded(b.owner, b.work.piece),
      'the reminded turns to end',
    )
    await cycle()
    expect(receipts(a.owner, a.work.piece).at(-1)).toMatchObject({ step: 'person' })
    const row = host()
      .workIncidentsForAPerson()
      .rows.find((one) => one.piece === a.work.piece)
    expect(row).toMatchObject({ kind: 'wait-circular', other: b.work.label })
    expect(incidentSays(row!, context.now())).toContain(` and ${b.work.label} wait on each other. `)
    waiting(a.owner, a.work.piece, { kind: 'time', at: context.now() + 3_600_000 })
    await cycle()
    expect(receipts(a.owner, a.work.piece).at(-1)).toMatchObject({ step: 'resolved' })
    expect(
      host()
        .workIncidentsForAPerson()
        .rows.map((one) => one.piece),
    ).not.toContain(a.work.piece)
  })

  it('589 · a reminder that never reached its holder keeps the circle on the ladder for the person', async () => {
    const { a, b } = await onEachOther()
    await cycle()
    const write = (event: Record<string, unknown>) =>
      (
        host() as unknown as { writeIntoItsLedger(owner: string, event: TranscriptEvent): void }
      ).writeIntoItsLedger(a.owner, event as unknown as TranscriptEvent)
    const revision = store().rootLines(a.work.piece)!.statusLine!.revision
    const messageId = 'fictional-circle-reminder'
    const text = 'A fictional reminder that never went.'
    const notice = { appNotice: 'a-work-wait-needs-attention', attribution: 'app_authored' }
    write({ type: 'message_queued', messageId, text, kind: 'notice', ...notice })
    write({
      type: 'work_reconciliation',
      incident: 'fictional-circle',
      piece: a.work.piece,
      kind: 'wait-circular',
      other: b.work.label,
      since: 1,
      waitKey: `${a.owner}:${String(revision)}`,
      step: 'holder',
      outcome: 'delivered',
      target: a.owner,
      messageId,
    })
    write({ type: 'message_unqueued', messageId, reason: 'abandoned', text, ...notice })
    await cycle()
    expect(
      host()
        .workIncidentsForAPerson()
        .rows.find((one) => one.piece === a.work.piece),
    ).toMatchObject({ kind: 'notice-not-delivered' })
  })

  it('589 · after a restart, a circle is told only from the run after a full sweep finds it again', async () => {
    const { a } = await onEachOther()
    await cycle()
    await host().closeAll()
    context.replaceHost(context.build())
    await launchSweep()
    expect(notices(a.owner)).toHaveLength(0)
    await cycle()
    expect(notices(a.owner)).toHaveLength(1)
  })

  it('589 · a parent its child holds, with the child marked waiting on the parent, keys the parent by that child', async () => {
    context.keepTurnsOpen()
    const a = await create()
    const { tools } = agentToolsFor(host(), a.owner)
    const call = (name: string, input: Record<string, unknown>) =>
      tools.find((tool) => tool.name === name)!.call(input)
    await call('create_agent', { profile_slug: 'fictional-circle-worker' })
    const given = (
      await call('give_work', {
        profile: 'fictional-circle-worker',
        to: 'new',
        conversation_title: 'Fictional circle',
        title: 'Fictional circle piece',
        brief: 'Produce a checked result.',
        definition_of_done: 'The result is checked.',
      })
    ).structured as { readonly outcome: string; readonly agent: string; readonly piece: string }
    expect(given.outcome).toBe('ok')
    await waitFor(() => store().theOpenTurn(given.agent) !== null, 'the worker turn')
    waiting(given.agent, given.piece, { kind: 'agent', piece: a.work.piece, label: a.work.label })
    const slots = (
      host() as unknown as {
        slots: Map<
          string,
          { session: { handle: { machine: { completeTurn(state: 'completed'): void } } } }
        >
      }
    ).slots
    slots.get(given.agent)!.session.handle.machine.completeTurn('completed')
    await waitFor(() => store().theOpenTurn(given.agent) === null, 'the worker turn to end')
    const child = store().workById(given.piece)!.label
    await cycle()
    await cycle()
    expect(said(notices(a.owner))).toContain(toldOfTheCircle(a.work.label, child))
    expect(said(notices(given.agent))).toContain(toldOfTheCircle(child, a.work.label))
    expect(
      receipts(a.owner, a.work.piece).find((one) => one.kind === 'wait-circular')?.waitKey,
    ).toBe(`${a.owner}:child:${given.piece}`)
  })
}
