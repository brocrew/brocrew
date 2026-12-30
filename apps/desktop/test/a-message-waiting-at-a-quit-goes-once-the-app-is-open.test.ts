import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { pauseKeptIn } from '../src/main/update-settings'
import { installSessionRelease } from '../src/main/window-navigation'
import { aServiceWorld, callAs } from './helpers/a-service-world'
import { THE_APP_ITSELF, type RuntimeHost } from './helpers/test-host'

const WAITED = 'Water the beds'
const A_NIGHT = 12 * 60 * 60_000
const SIX_DAYS = 12 * A_NIGHT
const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

type World = ReturnType<typeof aServiceWorld>
const worlds: World[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) await world.cleanUp()
})

/** The app with a gardener at work in as many conversations as asked, each turn held running. */
async function atWork(provider: Provider = 'claude', conversations = 1) {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('gardener', 'normal', provider)
  const pause = pauseKeptIn(world.folder)
  const host = world.aHost({ pause })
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
  /** Closes the app and opens it again six days later. */
  const closedAndOpened = async (startGapMs = 30, away = SIX_DAYS): Promise<RuntimeHost> => {
    const closing = host.closeAll()
    letGo()
    await closing
    world.turnsWait = null
    world.clock += away
    return world.aHost({ startGapMs, pause })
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

  it('goes by itself when closing the last window ended the app', async () => {
    const { world, host, id, closedAndOpened, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    // The window closes first, and the app quits because of it.
    const { ownerId } = world.window
    const closing = new Map<string, () => void>()
    installSessionRelease(
      { on: (event: string, then: () => void) => closing.set(event, then) } as never,
      () => void host.closeSessionsForOwner(ownerId),
      () => void host.closeSessionsForOwner(ownerId, 'it-comes-back'),
    )
    closing.get('destroyed')!()
    await closedAndOpened()
    await expect.poll(times).toBe(1)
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
    host.noteUserCommand(id, 'interrupted', world.window)
    void host.interrupt(id, world.window)
    const opened = await closedAndOpened()
    await settle()
    expect(times()).toBe(0)
    expect(waiting(id)).toEqual([expect.stringContaining(WAITED)])

    await opened.startAndSend(id, 'And the pots', world.window)
    await expect.poll(times).toBe(1)
  })

  it.each([
    ['Stop now', 'stopTurns'],
    ['Emergency stop', 'endProcesses'],
  ] as const)('goes after Resume when %s was pressed', async (_name, act) => {
    const { world, host, id, closedAndOpened, waiting, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    void host.pause(act, world.window)
    const opened = await closedAndOpened()
    await settle()
    expect(times()).toBe(0)
    await opened.pause('resume', world.window)
    await expect.poll(times).toBe(1)
    await settle()
    expect(times()).toBe(1)
    expect(waiting(id)).toEqual([])
  })

  it.each(['a person’s Stop', 'an agent’s Stop', 'Stop and send'] as const)(
    'a later Stop holds the words through a quit while %s is still pending',
    async (firstPress) => {
      const { world, host, id, closedAndOpened, waiting, times, letGo } = await atWork()
      await host.pause('pause', world.window)
      let agent: string | undefined
      if (firstPress === 'an agent’s Stop') {
        world.anAgent('neighbour', 'normal')
        agent = await world.aPersonOpens(host, 'neighbour')
        await host.queueMessage(id, WAITED, world.window)
      }

      let answerStop!: () => void
      world.stopsWait = new Promise<void>((resolve) => (answerStop = resolve))
      const presses: Promise<unknown>[] = []
      try {
        if (firstPress === 'Stop and send') {
          presses.push(host.sendInterrupting(id, WAITED, world.window))
        } else if (agent !== undefined) {
          presses.push(host.interrupt(id, { ownerId: agentCallerId(agent) }))
        } else {
          host.noteUserCommand(id, 'interrupted', world.window)
          presses.push(host.interrupt(id, world.window))
        }
        await expect.poll(() => world.stopsAsked).toEqual(['gardener'])
        if (firstPress === 'a person’s Stop') await host.queueMessage(id, WAITED, world.window)
        expect(waiting(id)).toEqual([WAITED])

        host.noteUserCommand(id, 'interrupted', world.window)
        presses.push(host.interrupt(id, world.window))
        expect(world.stopsAsked).toEqual(['gardener'])
      } finally {
        answerStop()
        letGo()
        await Promise.all(presses)
      }

      const opened = await closedAndOpened()
      await opened.pause('resume', world.window)
      await settle()
      expect(times()).toBe(0)
      expect(waiting(id)).toEqual([WAITED])
    },
  )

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
    const opened = await closedAndOpened()
    await opened.pause('resume', world.window)
    await expect.poll(times).toBe(1)
  })

  describe('left by an earlier quit', () => {
    /** Two conversations a quit closed with words waiting, the first of them by an earlier one. */
    async function anOldOneAndANewOne(
      waits: (world: World, host: RuntimeHost, id: string) => unknown,
    ) {
      const { world, host, ids, letGo, waiting, times } = await atWork('claude', 2)
      for (const id of ids) await waits(world, host, id)
      const closing = host.closeAll()
      letGo()
      await closing
      world.turnsWait = null
      // An app that starts nobody for it was opened and closed again, with only the second one open.
      world.clock += A_NIGHT
      world.store.closedByTheQuit([ids[1]!], world.clock)
      world.clock += A_NIGHT
      return { world, old: ids[0]!, recent: ids[1]!, waiting, times }
    }
    const byAPerson = (world: World, host: RuntimeHost, id: string) =>
      host.queueMessage(id, WAITED, world.window)
    const byAnAgent = (_world: World, host: RuntimeHost, id: string) =>
      host.queueMessage(id, WAITED, { ownerId: agentCallerId('a-neighbour') })

    it.each([
      ['a person’s message', byAPerson],
      ['another agent’s message', byAnAgent],
    ])('%s stays until somebody writes there', async (_what, waits) => {
      const { world, old, recent, waiting, times } = await anOldOneAndANewOne(waits)
      const opened = world.aHost({ startGapMs: 30 })
      await expect.poll(times).toBe(1)
      await settle()
      expect(times()).toBe(1)
      expect(waiting(recent)).toEqual([])
      expect(waiting(old)).toEqual([WAITED])

      // It stays at the launches after that one too, and goes with the next message.
      await opened.closeAll()
      world.clock += A_NIGHT
      const again = world.aHost({ startGapMs: 30 })
      await settle()
      expect(times()).toBe(1)
      await again.startAndSend(old, 'And the pots', world.window)
      await expect.poll(times).toBe(2)
    })
  })

  it('stays when the app was closed for more than a week, also at the launches after', async () => {
    const { world, host, id, closedAndOpened, waiting, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    const opened = await closedAndOpened(30, 16 * A_NIGHT)
    await settle()
    await opened.closeAll()
    world.clock += A_NIGHT
    world.aHost({ startGapMs: 30 })
    await settle()
    expect(times()).toBe(0)
    expect(waiting(id)).toEqual([WAITED])
  })

  it('goes at the next launch when the app was closed again before its turn', async () => {
    const { world, host, ids, closedAndOpened, waiting, times } = await atWork('claude', 2)
    for (const id of ids) await host.queueMessage(id, WAITED, world.window)
    const opened = await closedAndOpened(5_000)
    await expect.poll(times).toBe(1)
    await opened.closeAll()
    expect(ids.flatMap(waiting)).toEqual([WAITED])
    world.clock += A_NIGHT
    world.aHost({ startGapMs: 30 })
    await expect.poll(times).toBe(2)
    expect(ids.flatMap(waiting)).toEqual([])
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
