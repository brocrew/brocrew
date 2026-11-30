import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'

/**
 * A follow-up its giver sent while the holder was mid-turn is still held when the person archives
 * the holder. The archive keeps it, and Restore hands it over: once.
 */
describe('a follow-up held through archive and restore', () => {
  const world = aToolWatchingWorld({
    prefix: 'held-through-archive',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
  })
  const words = 'Please add the index as well.'

  it('is kept while its holder is archived, and reaches it once after Restore', async () => {
    const { pm, workerProfile } = await world.aPmAndItsWorkerProfile()
    const given = await world
      .toolsOf(pm)
      .call('give_work', newConversationGive(workerProfile, 'the pages', 'Write the pages.'))
    const worker = given['agent'] as string
    await waitFor(() => world.rowsOf(worker, 'permission_request').length === 1, 'its first turn')
    const sent = await world
      .toolsOf(pm)
      .call('message_agent', { agent: worker, text: words, piece: given['label'] as string })
    expect(sent).toMatchObject({ outcome: 'ok', delivery: 'queued', kind: 'follow-up' })
    const held = () =>
      world.store.messagesWaitingIn(worker).filter((one) => one.text === words).length
    const handedOver = () =>
      world.rowsOf(worker, 'user_turn').filter(({ event }) => event.text.includes(words)).length

    expect((await world.host.archiveConversation(worker)).done).toBe(true)
    expect([held(), handedOver()]).toEqual([1, 0])

    expect(world.host.restoreConversation(worker).done).toBe(true)
    // Restore starts the turn by itself. The archived turn's card stays undecided, so wait for the
    // new one before answering anything.
    await waitFor(
      () => handedOver() > 0 && world.rowsOf(worker, 'permission_request').length === 2,
      'the turn that carries the follow-up',
    )
    // That turn ends, and whatever a second copy would ride on gets its chance to start.
    const turns = world.rowsOf(worker, 'turn').length
    await world.unblockUntil(
      worker,
      () => world.rowsOf(worker, 'turn').length > turns,
      'the turn that carries it to end',
    )
    await (
      world.host as unknown as { workReconciler: { run(holders: Set<string>): Promise<void> } }
    ).workReconciler.run(new Set([worker]))
    expect([held(), handedOver()]).toEqual([0, 1])
  })
})
