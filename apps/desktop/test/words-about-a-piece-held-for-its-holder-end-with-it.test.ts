import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { callOn } from './helpers/call-tool'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { waitFor } from './lib/host-fixture'

/**
 * A giver hands files to a piece while its holder is busy, so the "files added" notice is held. If
 * the holder answers the piece in that turn, or the giver closes it, the notice is about work that
 * is over: it should not start a turn of its own afterwards. While the piece is still open, it does
 * start the next turn. Real host, real SQLite ledger, made-up conversations.
 */
describe('words about a piece held for its busy holder end with the piece', () => {
  const world = aToolWatchingWorld({
    prefix: 'held-files-added',
    clockStart: 7_200_000,
    runtime: ToolWatchingResumeRuntime,
    resources: true,
  })

  const turnsOn = (sessionId: string): number =>
    world.ledger(sessionId).filter((event) => event.type === 'turn').length

  const turnsSaying = (sessionId: string, words: string) =>
    world
      .ledger(sessionId)
      .filter((event) => event.type === 'user_turn' && event.text.includes(words))

  /** Answers the holder's permission card, so the turn it is in reaches its end. */
  const letTheTurnFinish = async (sessionId: string): Promise<void> => {
    const before = turnsOn(sessionId)
    await world.unblockUntil(sessionId, () => turnsOn(sessionId) > before, 'the turn to end')
  }

  /** A PM a person opened, and one worker it gave a piece to, whose first turn parks on a card. */
  const aPmAndItsWorker = async () => {
    await world.bringIdentityIntoBeing('worker')
    await world.personOpens('pm')
    const pmTools = world.theToolsetJustHandedOut()
    const given = await callOn(pmTools, 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'worker',
      title: 'paint the bench',
      brief: 'paint the bench',
      to: 'new',
      conversation_title: 'paint the bench',
    })
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    return {
      worker: given.agent as string,
      pmTools,
      workerTools: world.theToolsetJustHandedOut(),
      piece: given.piece as string,
      label: given.label as string,
    }
  }

  const handFiles = async (
    tools: ReturnType<typeof world.theToolsetJustHandedOut>,
    label: string,
  ) => {
    const file = join(world.root, 'colours.md')
    writeFileSync(file, 'blue, not red\n')
    const handed = await callOn(tools, 'update_work', { piece: label, resources: [file] })
    expect(handed.outcome, JSON.stringify(handed)).toBe('ok')
  }

  it('the holder answers: the held "files added" notice starts no turn about the finished piece', async () => {
    const { worker, pmTools, workerTools, piece, label } = await aPmAndItsWorker()
    await handFiles(pmTools, label)
    const replied = await callOn(workerTools, 'reply_to_parent', {
      piece: label,
      outcome: 'done',
      summary: 'Painted it red.',
    })
    expect(replied.outcome, JSON.stringify(replied)).toBe('ok')
    await letTheTurnFinish(worker)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(world.store.piecesOwnedBy(worker).find((one) => one.piece === piece)?.state).toBe(
      'answered',
    )
    expect(turnsSaying(worker, 'added files to').length).toBe(0)
  })

  it('the giver closes the piece: the held "files added" notice starts no turn about the closed piece', async () => {
    const { worker, pmTools, piece, label } = await aPmAndItsWorker()
    await handFiles(pmTools, label)
    const closed = await callOn(pmTools, 'update_work', { piece: label, close: true })
    expect(closed.outcome, JSON.stringify(closed)).toBe('ok')
    await letTheTurnFinish(worker)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(world.store.piecesOwnedBy(worker).find((one) => one.piece === piece)?.state).toBe(
      'closed',
    )
    expect(turnsSaying(worker, 'added files to').length).toBe(0)
  })

  it('control: the piece is still open, and the held notice starts the holder’s next turn', async () => {
    const { worker, pmTools, label } = await aPmAndItsWorker()
    await handFiles(pmTools, label)
    await letTheTurnFinish(worker)
    await waitFor(
      () => turnsSaying(worker, 'added files to').length === 1,
      'the notice to start a turn',
    )
  })
})
