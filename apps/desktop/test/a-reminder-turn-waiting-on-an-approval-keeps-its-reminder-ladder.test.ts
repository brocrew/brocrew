import { beforeEach, describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { callOn } from './helpers/call-tool'
import { waitFor } from './lib/f093-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'

/**
 * Card 857: a reminder turn that stops on an approval card is still that turn. Reading its worker as
 * waiting on the person closed the reminder as resolved, so the same reminder went out again after
 * every such turn and the giver was never told.
 */
describe('a reminder turn waiting on an approval keeps its reminder ladder', () => {
  const world = aToolWatchingWorld({
    prefix: 'ladder',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    extraDeps: () => ({ startGapMs: 5 }),
  })
  const call = (id: string, name: ToolName, args: Record<string, unknown>) =>
    callOn(agentToolsFor(world.host, id), name, args)
  const parkedOn = (id: string): string | undefined => {
    const events = world.ledger(id)
    const answered = new Set(
      events.flatMap((event) => (event.type === 'user_decision' ? [event.requestId] : [])),
    )
    return events
      .flatMap((event) =>
        event.type === 'permission_request' && !answered.has(event.id) ? [event.id] : [],
      )
      .at(-1)
  }
  const theCardOn = async (id: string): Promise<string> => {
    await waitFor(() => parkedOn(id) !== undefined, `${id} to ask for an approval`)
    return parkedOn(id) as string
  }
  /** A window claims a conversation once; a second claim is refused. */
  const claimed = new Set<string>()
  beforeEach(() => claimed.clear())
  const allow = async (id: string): Promise<void> => {
    const card = await theCardOn(id)
    if (!claimed.has(id)) world.host.claimSession(id, world.window)
    claimed.add(id)
    await world.host.respondPermission(id, card, { outcome: 'allow' }, world.window)
  }
  /** One whole reminder pass over `holder`, finished when it answers. */
  const aPassOver = (holder: string): Promise<void> =>
    (
      world.host as unknown as { workReconciler: { run(holders: Set<string>): Promise<void> } }
    ).workReconciler.run(new Set([holder]))
  const steps = (holder: string, piece: string, step: string, outcome: string) =>
    world.store
      .reconciliationReceipts(holder, piece)
      .filter((receipt) => receipt.step === step && receipt.outcome === outcome).length
  const remindersToldTo = (holder: string) =>
    world
      .ledger(holder)
      .filter((event) => event.type === 'user_turn' && event.text.includes('needs attention:'))
      .length

  const aPiece = async (profile: string) => {
    await world.bringIdentityIntoBeing(profile)
    const pm = await world.personOpens(`pm-of-${profile}`)
    const given = await call(pm, 'give_work', {
      to: 'new',
      conversation_title: `the job of ${profile}`,
      definition_of_done: 'The pages are written.',
      profile,
      title: `Pages by ${profile}`,
      brief: 'Write the pages.',
    })
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    const worker = given.agent as string
    await theCardOn(worker)
    return { pm, worker, piece: given.piece as string }
  }

  /** With the reminder turn parked: a pass runs, the person approves, and the turn ends. */
  const theLadderGoesOnToTheGiver = async (worker: string, piece: string): Promise<void> => {
    await waitFor(() => remindersToldTo(worker) === 1, 'the first reminder turn')
    await theCardOn(worker)
    await aPassOver(worker)
    expect(steps(worker, piece, 'resolved', 'resolved')).toBe(0)
    const ended = world.ledger(worker).filter((event) => event.type === 'turn').length
    await allow(worker)
    await waitFor(
      () => world.ledger(worker).filter((event) => event.type === 'turn').length > ended,
      'the reminder turn to end',
    )
    await aPassOver(worker)
    expect(steps(worker, piece, 'giver', 'planned')).toBe(0)
    world.clock += 60 * 60_000
    await aPassOver(worker)
    await waitFor(() => steps(worker, piece, 'giver', 'planned') === 1, 'the giver to be told')
    expect(steps(worker, piece, 'holder', 'planned')).toBe(1)
    expect(remindersToldTo(worker)).toBe(1)
  }

  it('for a piece whose worker ended its turn without replying', async () => {
    const { worker, piece } = await aPiece('worker')
    await allow(worker)
    await theLadderGoesOnToTheGiver(worker, piece)
  })

  it('for a wait whose awaited piece was withdrawn', async () => {
    const awaited = await aPiece('first-worker')
    const waiting = await aPiece('second-worker')
    const marked = await call(waiting.worker, 'update_work', {
      piece: waiting.piece,
      status: 'waiting on the first pages',
      on: { agent: awaited.piece },
    })
    expect(marked.outcome, JSON.stringify(marked)).toBe('ok')
    await allow(waiting.worker)
    await waitFor(
      () => world.ledger(waiting.worker).some((event) => event.type === 'turn'),
      'the waiting worker to finish its first turn',
    )
    const taken = await call(awaited.pm, 'withdraw_task', { piece: awaited.piece })
    expect(taken.outcome, JSON.stringify(taken)).toBe('ok')
    await theLadderGoesOnToTheGiver(waiting.worker, waiting.piece)
  })
})
