import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { createSessionStore } from '../src/main/db/session-store'
import * as log from '../src/main/logging/log'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { pauseKeptIn } from '../src/main/update-settings'
import { installSessionRelease } from '../src/main/window-navigation'
import { aServiceWorld, callAs } from './helpers/a-service-world'
import { THE_APP_ITSELF, type RuntimeHost } from './helpers/test-host'
import { theFirstFreeName } from './lib/the-first-free-name'

const WAITED = 'Water the beds'
const A_NIGHT = 12 * 60 * 60_000
const SIX_DAYS = 12 * A_NIGHT
const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

type World = ReturnType<typeof aServiceWorld>
const worlds: World[] = []
/** Lets the turns still held in an app that crashed go, once its test is over. */
const turnsOfACrash: (() => void)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) {
    const closing = world.cleanUp()
    for (const letGo of turnsOfACrash.splice(0)) letGo()
    await closing
  }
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
  const closedAndOpened = async (
    startGapMs = 30,
    away = SIX_DAYS,
    open = host,
  ): Promise<RuntimeHost> => {
    const closing = open.closeAll()
    letGo()
    await closing
    world.turnsWait = null
    world.clock += away
    return world.aHost({ startGapMs, pause })
  }
  /** The app ends without a quit, its turns never finish, and it is opened again. */
  const crashedAndOpened = (startGapMs = 30, away = SIX_DAYS): RuntimeHost => {
    turnsOfACrash.push(letGo)
    world.turnsWait = null
    world.clock += away
    const store = createSessionStore(world.db, () => world.clock++, undefined, theFirstFreeName)
    Object.assign(world, { store })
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
    crashedAndOpened,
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

  describe.each([
    ['Stop now', 'stopTurns'],
    ['Emergency stop', 'endProcesses'],
  ] as const)('while %s is still taking effect', (_name, act) => {
    it.each(['Stop', 'Close'] as const)(
      'waits where a person also pressed %s, through a quit and Resume',
      async (press) => {
        const { world, host, id, letGo, closedAndOpened, waiting, times } = await atWork()
        await host.queueMessage(id, WAITED, world.window)
        let takesEffect!: () => void
        const pending = new Promise<void>((resolve) => (takesEffect = resolve))
        world.stopsWait = pending
        const handle = world.handles.at(-1)!.handle
        const close = handle.close.bind(handle)
        vi.spyOn(handle, 'close').mockImplementation((...args) =>
          pending.then(() => close(...args)),
        )

        const presses: Promise<unknown>[] = [host.pause(act, world.window)]
        if (press === 'Stop') {
          host.noteUserCommand(id, 'interrupted', world.window)
          presses.push(host.interrupt(id, world.window))
        } else {
          host.noteUserCommand(id, 'closed', world.window)
          presses.push(host.close(id, world.window))
        }
        takesEffect()
        letGo()
        await Promise.all(presses)

        const opened = await closedAndOpened()
        await opened.pause('resume', world.window)
        await settle()
        expect(times()).toBe(0)
        expect(waiting(id)).toEqual([WAITED])
      },
    )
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

describe('a message that waited when the app crashed', () => {
  const timesSent = (world: World, words: string) =>
    world.sent.filter((one) => one.words.includes(words)).length
  const POTS = 'And the pots'

  it.each(['claude', 'codex'] as const)('goes by itself, once and in order, on %s', async (on) => {
    const { world, host, id, crashedAndOpened, waiting } = await atWork(on)
    await host.queueMessage(id, WAITED, world.window)
    await host.queueMessage(id, POTS, world.window)
    crashedAndOpened()
    await expect.poll(() => waiting(id)).toEqual([])
    await settle()
    expect([WAITED, POTS].map((words) => timesSent(world, words))).toEqual([1, 1])
    const sent = world.sent.map(({ words }) => words).join()
    expect(sent.indexOf(WAITED)).toBeLessThan(sent.indexOf(POTS))
  })

  it('goes once each: another agent’s message, its answer and its reply', async () => {
    const { world, host, id, crashedAndOpened, waiting } = await atWork()
    world.anAgent('neighbour', 'normal')
    const neighbour = await world.aPersonOpens(host, 'neighbour')
    const does = async (who: string, ...call: [Parameters<typeof callAs>[2], object]) => {
      const { structured, text } = await callAs(host, who, call[0], { ...call[1] })
      expect(structured, text).toMatchObject({ outcome: 'ok' })
      return structured
    }
    const { question } = await does(id, 'ask_question', {
      who_answers: 'an-agent',
      agent: neighbour,
      question: 'Which beds are dry?',
    })
    const given = await world.gives(host, id, 'neighbour')
    if (!given.ok) throw new Error(JSON.stringify(given))
    await does(neighbour, 'message_agent', { agent: id, text: 'The hose is mended' })
    await does(neighbour, 'answer_question', {
      question,
      asked_by: id,
      answers: [{ part: 'answer', answer: ['The rose beds'] }],
    })
    await does(given.owner, 'reply_to_parent', {
      piece: given.label,
      outcome: 'done',
      summary: 'The room is booked for ten people',
    })
    expect(waiting(id)).toHaveLength(3)
    const before = world.ledger(neighbour).length
    crashedAndOpened()
    await expect.poll(() => waiting(id)).toEqual([])
    await settle()
    for (const words of [
      'The hose is mended',
      'The rose beds',
      'The room is booked for ten people',
    ])
      expect(timesSent(world, words), words).toBe(1)
    const news = world.ledger(neighbour).slice(before)
    expect(news.filter(({ type }) => type === 'reply_undelivered')).toEqual([])
  })

  it('gives a further task once, and its giver hears what it hears after a quit', async () => {
    const MOW = 'Mow the lawn'
    const heard: unknown[] = []
    for (const end of ['crashedAndOpened', 'closedAndOpened'] as const) {
      const work = await atWork()
      const { world, host, id, waiting } = work
      world.anAgent('neighbour', 'normal')
      const neighbour = await world.aPersonOpens(host, 'neighbour')
      const given = await world.gives(host, neighbour, 'gardener', { to: id, brief: MOW })
      if (!given.ok) throw new Error(JSON.stringify(given))
      expect(waiting(id)).toHaveLength(1)
      await work[end]()
      await expect.poll(() => timesSent(world, MOW)).toBe(1)
      await settle()
      expect(timesSent(world, MOW), end).toBe(1)
      heard.push(
        world
          .ledger(neighbour)
          .flatMap((event) =>
            (event.type === 'user_turn' || event.type === 'message_queued') && event.appNotice
              ? [event.appNotice]
              : [],
          ),
      )
    }
    expect(heard[0]).toEqual(heard[1])
  })

  describe.each([
    ['Pause', 'pause'],
    ['Stop now', 'stopTurns'],
    ['Emergency stop', 'endProcesses'],
  ] as const)('while everything was paused by %s', (_name, act) => {
    it.each([
      ['a crash', ['crash']],
      ['two crashes', ['crash', 'crash']],
      ['a crash, then a quit', ['crash', 'quit']],
      ['a quit, then a crash', ['quit', 'crash']],
    ])('goes at Resume, once and in order, after %s', async (_ends, ends) => {
      const { world, host, id, closedAndOpened, crashedAndOpened, waiting } = await atWork()
      await host.queueMessage(id, WAITED, world.window)
      void host.pause(act, world.window)
      await settle()
      await host.startAndSend(id, POTS, world.window)
      let opened = host
      for (const end of ends) {
        opened =
          end === 'crash'
            ? crashedAndOpened(30, 16 * A_NIGHT)
            : await closedAndOpened(30, 16 * A_NIGHT, opened)
        await settle()
        expect(waiting(id)).toEqual([WAITED, POTS])
        expect([WAITED, POTS].map((words) => timesSent(world, words))).toEqual([0, 0])
      }
      await opened.pause('resume', world.window)
      await expect.poll(() => waiting(id)).toEqual([])
      await settle()
      expect([WAITED, POTS].map((words) => timesSent(world, words))).toEqual([1, 1])
      const sent = world.sent.map(({ words }) => words).join()
      expect(sent.indexOf(WAITED)).toBeLessThan(sent.indexOf(POTS))
    })
  })

  it('goes once from each conversation when a second crash comes as they go out', async () => {
    const { world, host, ids, crashedAndOpened, waiting, times } = await atWork('claude', 3)
    for (const id of ids) await host.queueMessage(id, WAITED, world.window)
    crashedAndOpened(5_000)
    await expect.poll(times).toBe(1)
    await settle()
    crashedAndOpened(30, A_NIGHT)
    await expect.poll(times).toBe(3)
    await settle()
    expect(times()).toBe(3)
    expect(ids.flatMap(waiting)).toEqual([])
  })

  it('stays away when it was cancelled before', async () => {
    const { world, host, id, crashedAndOpened, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    const { messageId } = world.store.messagesWaitingIn(id)[0]!
    await host.cancelQueuedMessage(id, messageId, world.window)
    crashedAndOpened()
    await settle()
    expect(times()).toBe(0)
  })

  it('waits where a person stopped it, until somebody writes there', async () => {
    const { world, host, id, crashedAndOpened, waiting, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    host.noteUserCommand(id, 'interrupted', world.window)
    void host.interrupt(id, world.window)
    await settle()
    const opened = crashedAndOpened()
    await settle()
    expect(times()).toBe(0)
    expect(waiting(id)).toEqual([WAITED])
    await opened.startAndSend(id, POTS, world.window)
    await expect.poll(times).toBe(1)
  })

  it('is recorded as not sent when the crash was more than a week ago, and the log counts it', async () => {
    const logged = vi.spyOn(log, 'logInfo')
    const { world, host, id, crashedAndOpened, waiting, times } = await atWork()
    await host.queueMessage(id, WAITED, world.window)
    crashedAndOpened(30, 16 * A_NIGHT)
    await settle()
    expect(times()).toBe(0)
    expect(waiting(id)).toEqual([])
    expect(logged).toHaveBeenCalledWith(
      'startup',
      'messages: settled 1 left waiting to be sent by a previous run',
    )
  })

  it('leaves what an earlier quit left where it is', async () => {
    const { world, host, ids, letGo, waiting, times } = await atWork('claude', 2)
    const [old, recent] = [ids[0]!, ids[1]!]
    await host.queueMessage(old, WAITED, world.window)
    const closing = host.closeAll()
    letGo()
    await closing
    world.turnsWait = null
    world.clock += 16 * A_NIGHT
    const opened = world.aHost({ startGapMs: 30 })
    world.turnsWait = new Promise((resolve) => turnsOfACrash.push(resolve))
    await opened.startAndSend(recent, 'Look at the pond', world.window)
    await opened.queueMessage(recent, POTS, world.window)
    world.turnsWait = null
    world.clock += A_NIGHT
    const store = createSessionStore(world.db, () => world.clock++, undefined, theFirstFreeName)
    world.aHost({ startGapMs: 30, store })
    await expect.poll(() => timesSent(world, POTS)).toBe(1)
    await settle()
    expect(times()).toBe(0)
    expect(waiting(old)).toEqual([WAITED])
  })

  it('leaves what the person was asked as it is where nothing waited', async () => {
    const { world, host, ids, crashedAndOpened, times } = await atWork('claude', 2)
    for (const id of ids) {
      const { structured, text } = await callAs(host, id, 'ask_question', {
        who_answers: 'a-person',
        question: 'Which beds first?',
      })
      expect(structured, text).toMatchObject({ outcome: 'ok' })
    }
    await host.queueMessage(ids[0]!, WAITED, world.window)
    crashedAndOpened()
    await expect.poll(times).toBe(1)
    const [withWords, without] = ids.map((id) =>
      world.store.routedRequestsOf(id).map(({ state }) => state),
    )
    expect(withWords).toHaveLength(1)
    expect(withWords).toEqual(without)
  })
})
