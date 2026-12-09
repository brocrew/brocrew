import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { waitFor } from './lib/f093-host'

/**
 * Taking over a conversation this window already holds is not refused: the window stays attached
 * and is handed the conversation again. Fictional agents and fake providers.
 */
describe('taking over a conversation this window already holds', () => {
  const world = aToolWatchingWorld({
    prefix: 'claim-twice',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
  })
  type Row = Record<string, unknown> & { type: string }
  const cardOpen = (id: string): boolean =>
    (world.ledger(id) as unknown as Row[]).some((row) => row.type === 'permission_request')

  it('stays attached when taken over a second time', async () => {
    await world.bringIdentityIntoBeing('worker', 'claude')
    const giver = await world.personOpens('pm', world.host, 'claude')
    const given = await world.toolsOf(giver).call('give_work', {
      profile: 'worker',
      to: 'new',
      conversation_title: 'fictional pages',
      title: 'the fictional pages',
      brief: 'write the fictional pages',
      definition_of_done: 'The fictional pages are written.',
    })
    const worker = given.agent as string
    await waitFor(() => cardOpen(worker), 'the worker to be busy')

    expect(world.host.claimSession(worker, world.window).sessionId).toBe(worker)
    expect(world.host.claimSession(worker, world.window).sessionId).toBe(worker)
  })
})
