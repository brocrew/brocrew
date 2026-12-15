import { afterEach, describe, expect, it } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { settleFixtureTurns } from './lib/host-fixture'

/**
 * What a quit records, before anything of the quit is torn down: the conversations still running
 * are stamped as closed by the quit, at one time, once, and the quit takes no new launch after.
 * A conversation already stopped is not stamped, so it comes back closed.
 */

const settle = () => settleFixtureTurns(4, 25)

describe('what a quit records', () => {
  let world: AServiceWorld
  afterEach(async () => world.cleanUp())

  async function aConversation(host: RuntimeHost): Promise<string> {
    const { sessionId } = await host.createSession(
      {
        provider: 'claude',
        profileId: 'helper',
        cwd: world.folder,
        connectionId: 'claude:sign-in',
        model: 'fake-claude-a',
        reasoningEffort: 'low',
      },
      world.window,
    )
    await host.send(sessionId, 'A fictional first message.', world.window)
    await settle()
    return sessionId
  }

  const stamp = (conversation: string) =>
    (
      world.db
        .prepare('SELECT closed_by_the_quit_at AS at FROM provider_session WHERE id = ?')
        .get(conversation) as { at: number | null }
    ).at

  const changes = () => (world.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

  async function threeConversations() {
    world = aServiceWorld()
    world.anAgent('helper', 'normal')
    const host = world.aHost({ closeDrainTimeoutMs: 25 })
    const first = await aConversation(host)
    const second = await aConversation(host)
    const stopped = await aConversation(host)
    await host.close(stopped, world.window)
    await settle()
    return { host, first, second, stopped }
  }

  it('stamps the running conversations at one time and leaves a stopped one unstamped', async () => {
    const { host, first, second, stopped } = await threeConversations()
    expect([stamp(first), stamp(second), stamp(stopped)]).toEqual([null, null, null])

    await host.recordOpenForQuit()

    expect(stamp(first)).not.toBeNull()
    expect(stamp(second)).toBe(stamp(first))
    expect(stamp(stopped)).toBeNull()
    await host.closeAll()
  })

  it('records once: a second call answers the same wait and writes nothing', async () => {
    const { host, first } = await threeConversations()

    const recorded = host.recordOpenForQuit()
    await recorded
    const at = stamp(first)
    const changedByThen = changes()

    const again = host.recordOpenForQuit()
    expect(again).toBe(recorded)
    await again
    expect(changes()).toBe(changedByThen)
    await host.closeAll()

    expect(stamp(first)).toBe(at)
  })

  it('takes no new launch once the quit has recorded', async () => {
    const { host } = await threeConversations()

    await host.recordOpenForQuit()

    await expect(aConversation(host)).rejects.toThrow()
    await host.closeAll()
  })

  it('the quit that closes everything records the same, and only once', async () => {
    const { host, first, second, stopped } = await threeConversations()

    await host.closeAll()

    expect(stamp(first)).not.toBeNull()
    expect(stamp(second)).toBe(stamp(first))
    expect(stamp(stopped)).toBeNull()
  })
})
