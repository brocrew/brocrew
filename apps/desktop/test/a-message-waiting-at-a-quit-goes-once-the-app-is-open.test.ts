import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { aServiceWorld, callAs } from './helpers/a-service-world'
import { THE_APP_ITSELF, type RuntimeHost } from './helpers/test-host'

const WAITED = 'Water the beds'
const TWO_WEEKS = 14 * 24 * 60 * 60_000
const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) await world.cleanUp()
})

/** The app with a gardener at work in as many conversations as asked, each turn held running. */
async function atWork(provider: Provider = 'claude', conversations = 1) {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('gardener', 'normal', provider)
  const host = world.aHost()
  let letGo!: () => void
  const works = async (id: string, words: string) => {
    world.turnsWait = new Promise((resolve) => (letGo = resolve))
    await host.send(id, words, world.window)
    await expect.poll(() => world.store.theOpenTurn(id)).not.toBeNull()
  }
  const ids: string[] = []
  for (let at = 0; at < conversations; at += 1) {
    const { sessionId: id } = await host.createSession(
      { provider, profileId: 'gardener', cwd: world.folder, approvalMode: 'auto' },
      world.window,
    )
    await works(id, 'Look at the garden')
    ids.push(id)
  }
  /** Closes the app and opens it again two weeks later. */
  const closedAndOpened = async (): Promise<RuntimeHost> => {
    const closing = host.closeAll()
    letGo()
    await closing
    world.turnsWait = null
    world.clock += TWO_WEEKS
    return world.aHost({ startGapMs: 30 })
  }
  const waiting = (id: string) => world.store.messagesWaitingIn(id).map(({ text }) => text)
  const times = () => world.sent.filter(({ words }) => words.includes(WAITED)).length
  return {
    world,
    host,
    id: ids[0]!,
    ids,
    works,
    letGo: () => letGo(),
    closedAndOpened,
    waiting,
    times,
  }
}

describe('a message that waited when the app was closed', () => {
  it.each(['claude', 'codex'] as const)('goes by itself, once, on %s', async (provider) => {
    const { world, host, id, closedAndOpened, waiting, times } = await atWork(provider)
    await host.queueMessage(id, WAITED, world.window)
    await closedAndOpened()
    await expect.poll(times).toBe(1)
    await settle()
    expect(times()).toBe(1)
    expect(waiting(id)).toEqual([])
  })

  it('goes by itself when another agent wrote it', async () => {
    const { world, host, id, closedAndOpened, times } = await atWork()
    world.anAgent('neighbour', 'normal')
    const neighbour = await world.aPersonOpens(host, 'neighbour')
    await host.queueMessage(id, WAITED, { ownerId: agentCallerId(neighbour) })
    await closedAndOpened()
    await expect.poll(times).toBe(1)
  })

  it('⛔ a notice of the app’s own starts nobody', async () => {
    const { world, host, id, closedAndOpened, waiting } = await atWork()
    await host.queueMessage(id, WAITED, THE_APP_ITSELF, [], 'notice', {
      appNotice: 'background-work-that-ended-in-a-pause',
    })
    expect(waiting(id)).toHaveLength(1)
    const starts = world.handles.length
    await closedAndOpened()
    await settle()
    expect(world.handles).toHaveLength(starts)
    expect(waiting(id)).toHaveLength(1)
  })

  it('stays away when it was cancelled before', async () => {
    const { world, host, id, closedAndOpened, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    await host.cancelQueuedMessage(
      id,
      world.store.messagesWaitingIn(id)[0]!.messageId,
      world.window,
    )
    await closedAndOpened()
    await settle()
    expect(times()).toBe(0)
  })

  it.each(['a message', 'given work'])('%s waits where a person stopped it', async (what) => {
    const { world, host, id, closedAndOpened, waiting, times } = await atWork()
    if (what === 'a message') await host.queueMessage(id, WAITED, world.window)
    else {
      world.anAgent('neighbour', 'normal')
      const given = await callAs(host, await world.aPersonOpens(host, 'neighbour'), 'give_work', {
        to: id,
        profile: 'gardener',
        title: 'The beds',
        brief: WAITED,
        definition_of_done: 'The beds are wet.',
      })
      expect(given.structured, given.text).toMatchObject({ outcome: 'ok' })
    }
    await host.pause('stopTurns', world.window)
    const opened = await closedAndOpened()
    await opened.pause('resume', world.window)
    await settle()
    expect(times()).toBe(0)
    expect(waiting(id)).toEqual([expect.stringContaining(WAITED)])

    await opened.startAndSend(id, 'And the pots', world.window)
    await expect.poll(times).toBe(1)
  })

  it('goes by itself when the stop was earlier and the agent has worked for another since', async () => {
    const { world, host, id, letGo, closedAndOpened, times } = await atWork()
    world.anAgent('neighbour', 'normal')
    const stopped = host.interrupt(id, world.window)
    letGo()
    await stopped
    await expect.poll(() => world.store.theOpenTurn(id)).toBeNull()
    world.turnsWait = null
    const neighbour = { ownerId: agentCallerId(await world.aPersonOpens(host, 'neighbour')) }
    await host.queueMessage(id, 'Rake the path', neighbour)
    await expect.poll(() => world.sent.some(({ words }) => words.includes('Rake'))).toBe(true)
    await host.pause('pause', world.window)
    await host.queueMessage(id, WAITED, neighbour)
    await closedAndOpened()
    await expect.poll(times).toBe(1)
  })

  it('waits its turn: several conversations start one after another', async () => {
    const { world, host, ids, closedAndOpened, times } = await atWork('claude', 3)
    for (const id of ids) await host.queueMessage(id, WAITED, world.window)
    const starts: number[] = []
    const resume = FakeRuntime.prototype.resume
    vi.spyOn(FakeRuntime.prototype, 'resume').mockImplementation(function (
      this: FakeRuntime,
      ...args
    ) {
      starts.push(performance.now())
      return resume.apply(this, args)
    })
    await closedAndOpened()
    await expect.poll(times).toBe(3)
    expect(starts).toHaveLength(3)
    for (const at of [1, 2]) expect(starts[at]! - starts[at - 1]!).toBeGreaterThan(100)
  })
})
