import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { callOn } from './helpers/call-tool'
import { waitFor } from './lib/f093-host'

/**
 * A person archives a worker whose piece waits on purpose. Nothing will wake it there, so its giver
 * is told the piece is not being worked on, as for a turn the archive cuts, and the worker's own
 * timed wait does not wake it while it is archived. Fictional agents only; no provider runs.
 */

const STOPPED = 'is not being worked on: it was stopped.'
const AN_HOUR = 3_600_000

describe('a person archives a worker whose piece waits on purpose', () => {
  const world = aToolWatchingWorld({
    prefix: 'archived-waiting-worker',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
  })
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 300))
  const reconcile = async () => {
    for (let pass = 0; pass < 3; pass += 1) {
      await (world.host as unknown as { reconcileWork(): Promise<void> }).reconcileWork()
      await settle()
    }
  }
  const rowsOf = (id: string) =>
    world.ledger(id) as unknown as { type: string; text?: string; cause?: string; id?: string }[]
  const toldItStopped = (id: string) =>
    rowsOf(id).filter((row) => row.type === 'user_turn' && row.text?.includes(STOPPED)).length
  const receipts = (id: string) =>
    rowsOf(id)
      .filter((row) => row.type === 'work_stall_told')
      .map((row) => row.cause)
  /** What would wake or feed a conversation: a new provider life aside, its words and turns. */
  const inbound = (id: string) =>
    rowsOf(id).filter((row) => ['message_queued', 'user_turn', 'reopened'].includes(row.type))
      .length

  /** A giver and its worker, whose turn marks its piece as waiting and then ends. */
  async function aWorkerThatWaits(
    mark: (workerTools: ReturnType<typeof world.theToolsetJustHandedOut>, piece: string) => unknown,
  ) {
    await world.bringIdentityIntoBeing('worker')
    const giver = await world.personOpens('pm')
    const giverTools = world.theToolsetJustHandedOut()
    const given = await callOn(giverTools, 'give_work', {
      to: 'new',
      conversation_title: 'the fictional pages',
      definition_of_done: 'The fictional pages are written.',
      profile: 'worker',
      title: 'the fictional pages',
      brief: 'write the fictional pages',
    })
    const worker = given.agent as string
    const piece = given.piece as string
    const workerTools = world.theToolsetJustHandedOut()
    await waitFor(() => rowsOf(worker).some((row) => row.type === 'permission_request'), 'the card')
    await mark(workerTools, piece)
    const card = rowsOf(worker)
      .filter((row) => row.type === 'permission_request')
      .at(-1)!
    world.host.claimSession(worker, world.window)
    await world.host.respondPermission(worker, card.id!, { outcome: 'allow' }, world.window)
    await waitFor(() => rowsOf(worker).some((row) => row.type === 'turn'), 'the turn to end')
    await settle()
    const pieceNow = () => world.store.piecesOwnedBy(worker).find((one) => one.piece === piece)
    expect(pieceNow()?.state).toBe('waiting-on-purpose')
    expect([toldItStopped(giver), receipts(giver)]).toEqual([0, []])
    return { giver, worker, piece, pieceNow }
  }

  const aWorkerOnATimedWait = () => {
    let due = 0
    return aWorkerThatWaits(async (tools, piece) => {
      due = world.clock + AN_HOUR
      const marked = await callOn(tools, 'update_work', {
        piece,
        status: 'waiting for the fictional nightly build',
        on: { time: new Date(due).toISOString() },
      })
      expect(marked.outcome).toBe('ok')
    }).then((run) => ({ ...run, due }))
  }

  it('tells the giver, once, as for a turn the archive cuts', async () => {
    const run = await aWorkerOnATimedWait()

    expect(await world.host.archiveConversation(run.worker)).toMatchObject({ done: true })

    await waitFor(() => toldItStopped(run.giver) > 0, 'the giver to be told')
    await reconcile()
    expect([toldItStopped(run.giver), receipts(run.giver)]).toEqual([1, ['turn_interrupted']])
  })

  it('does not wake the archived worker when its time comes', async () => {
    const run = await aWorkerOnATimedWait()
    expect(await world.host.archiveConversation(run.worker)).toMatchObject({ done: true })
    await settle()
    const before = { lives: world.handles.length, inbound: inbound(run.worker) }

    world.clock = run.due + AN_HOUR
    await reconcile()

    expect({ lives: world.handles.length, inbound: inbound(run.worker) }).toEqual(before)
    expect(toldItStopped(run.giver)).toBe(1)
    expect(receipts(run.giver)).toEqual(['turn_interrupted'])
  })

  it('tells nobody again once the person restores the worker before its time', async () => {
    const run = await aWorkerOnATimedWait()
    expect(await world.host.archiveConversation(run.worker)).toMatchObject({ done: true })
    await waitFor(() => toldItStopped(run.giver) > 0, 'the giver to be told')

    expect(world.host.restoreConversation(run.worker)).toMatchObject({ done: true })
    await reconcile()

    expect(run.pieceNow()?.state).toBe('waiting-on-purpose')
    expect([toldItStopped(run.giver), receipts(run.giver)]).toEqual([1, ['turn_interrupted']])
  })

  it('tells the giver when the worker waits on a person’s answer', async () => {
    const run = await aWorkerThatWaits(async (tools, piece) => {
      const asked = await callOn(tools, 'ask_question', {
        piece,
        who_answers: 'a-person',
        question: 'Which fictional page comes first?',
      })
      const marked = await callOn(tools, 'update_work', {
        piece,
        status: 'waiting on the person',
        on: { person: asked.question as string },
      })
      expect(marked.outcome).toBe('ok')
    })

    expect(await world.host.archiveConversation(run.worker)).toMatchObject({ done: true })

    await waitFor(() => toldItStopped(run.giver) > 0, 'the giver to be told')
    await reconcile()
    expect([toldItStopped(run.giver), receipts(run.giver)]).toEqual([1, ['turn_interrupted']])
  })
})
