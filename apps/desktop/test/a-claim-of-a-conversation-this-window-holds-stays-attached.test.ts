import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'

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

  it('stays attached when taken over a second time', async () => {
    await world.bringIdentityIntoBeing('worker', 'claude')
    const giver = await world.personOpens('pm', world.host, 'claude')
    const given = await world
      .toolsOf(giver)
      .call('give_work', newConversationGive('worker', 'fictional pages', 'write the pages'))
    const worker = given.agent as string
    await world.cardOn(worker)

    expect(world.host.claimSession(worker, world.window).sessionId).toBe(worker)
    expect(world.host.claimSession(worker, world.window).sessionId).toBe(worker)
  })
})
