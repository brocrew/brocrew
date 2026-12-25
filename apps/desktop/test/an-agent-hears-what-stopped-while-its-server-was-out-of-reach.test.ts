import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const SAID =
  'While BroCrew was not connected to your server, your background work there stopped: ' +
  '“npm run watch”. Start it again if it’s still needed.'
const RUNNING = [{ id: 'fictional-task', description: 'npm run watch' }]

beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }))
afterEach(() => void vi.useRealTimers())

/** A conversation on a server that left a command running in the background, for given work or not. */
async function leftRunning(
  provider: 'codex' | 'claude',
  how: 'normal' | 'drop' = 'normal',
  forGivenWork = false,
  idleStopAfterMs?: number,
) {
  const made = fixture(how, [], undefined, provider)
  const open = () =>
    made.host(false, { startGapMs: 100, idleStopAfterMs }, { statesMoved: () => {} })
  let app = open()
  let sink = new RecordingSink('webContents:1')
  const id = await create(app, sink, made.connection.id, undefined, provider)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Watch it.' })
  const handle = await made.start.mock.results[0]!.value
  const events = () => made.world.store.events(id).map(({ event }) => event)
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20))
  if (how === 'normal')
    await vi.waitFor(() => expect(events().some((one) => one.type === 'turn')).toBe(true))
  const giver = forGivenWork
    ? await create(app, sink, made.connection.id, undefined, provider)
    : undefined
  if (giver !== undefined) {
    const given = app.giveWork(
      {
        profile: 'brobot',
        to: id,
        title: 'Fictional watch',
        brief: 'Watch the fictional folder.',
        definition_of_done: 'A fictional change was seen.',
      },
      { ownerId: agentCallerId(giver) },
    )
    expect(await given).not.toHaveProperty('refused')
    await vi.waitFor(() => expect(events().filter((one) => one.type === 'turn')).toHaveLength(2))
  }
  const says = async (running: typeof RUNNING) => {
    const before = events().filter((one) => one.type === 'background_work').length
    handle.simulateBackgroundWork({ running })
    await vi.waitFor(() =>
      expect(events().filter((one) => one.type === 'background_work')).toHaveLength(before + 1),
    )
    await settle()
  }
  await says(RUNNING)
  return {
    ...made,
    handle,
    says,
    settle,
    /** What whoever gave it work was told of the stop. */
    itsGiverWasTold: () =>
      made.world.store
        .events(giver!)
        .flatMap(({ event }) =>
          event.type === 'user_turn' && event.text.includes('npm run watch') ? [event.text] : [],
        ),
    /** Each time a turn's words named what stopped, with what they said of it. */
    told: () =>
      events().flatMap((one) =>
        one.type === 'user_turn' ? (one.text.match(/.*“npm run watch”.*/g) ?? []) : [],
      ),
    lose: async () => {
      made.client.close()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      await settle()
    },
    /** The server started again meanwhile, which ends what runs there, or it did not. */
    meetAgain: async (restarted = true) => {
      made.nextLink(restarted)
      await app.checkServerStatus(id, sink)
      await settle()
    },
    /** Its paced start has had its turn, and BroCrew has looked again at what waits for a server. */
    later: async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 200))
      vi.advanceTimersByTime(30_000)
      await settle()
    },
    send: (text: string) =>
      executeRuntimeCommand(app, sink, { kind: 'startAndSend', sessionId: id, text }),
    pause: (act: 'endProcesses' | 'resume') =>
      executeRuntimeCommand(app, sink, { kind: 'pause', act }),
    /** The person's words wait while everything is paused. */
    queueWhilePaused: async (text: string) => {
      await executeRuntimeCommand(app, sink, { kind: 'pause', act: 'pause' })
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text })
      expect(made.world.store.messagesWaitingIn(id)).toHaveLength(1)
    },
    /** How often words of a person went in. */
    wentIn: (text: string) =>
      events().filter((one) => one.type === 'user_turn' && one.text.includes(text)).length,
    /** Closed long enough for the server to notice. */
    quit: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      await settle()
    },
    /** Its server is reached again as BroCrew opens, which asks it by itself. */
    openAgain: (restarted = true) => {
      made.nextLink(restarted)
      app = open()
      sink = new RecordingSink('webContents:2')
    },
    done: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    },
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`is started and told once, its server having started again: ${provider}`, async () => {
    const f = await leftRunning(provider)
    try {
      await f.lose()
      await f.meetAgain()
      await vi.waitFor(() => expect(f.told()).toEqual([SAID]))
      expect(f.resume).toHaveBeenCalledOnce()
      await f.later()
      await f.later()
      expect(f.told()).toHaveLength(1)
    } finally {
      await f.done()
    }
  })

  it.each([false, true])(
    `⛔ Emergency stop meanwhile: nobody starts it to have it run its command again: ${provider}, its server started again: %s`,
    async (restarted) => {
      const f = await leftRunning(provider)
      try {
        await f.lose()
        await f.pause('endProcesses')
        await f.meetAgain(restarted)
        await f.pause('resume')
        await f.later()
        await f.later()
        expect(f.told()).toEqual([])
        expect(f.resume).not.toHaveBeenCalled()
      } finally {
        await f.done()
      }
    },
  )

  it(`hears it with a message sent before that, and only once: ${provider}`, async () => {
    const f = await leftRunning(provider)
    try {
      await f.lose()
      await f.meetAgain()
      await f.send('How far is it?')
      await vi.waitFor(() => expect(f.told()).toHaveLength(1))
      await f.later()
      await f.later()
      expect(f.told()).toHaveLength(1)
      expect(f.resume).toHaveBeenCalledOnce()
    } finally {
      await f.done()
    }
  })

  it(`is neither started nor told anything when nothing was running: ${provider}`, async () => {
    const f = await leftRunning(provider)
    try {
      await f.says([])
      await f.lose()
      await f.meetAgain()
      await f.later()
      expect(f.told()).toHaveLength(0)
      expect(f.resume).not.toHaveBeenCalled()
    } finally {
      await f.done()
    }
  })

  it.each(['the link was lost', 'BroCrew was closed'] as const)(
    `goes on with what it runs while %s, and is not stopped for being idle: ${provider}`,
    async (how) => {
      const f = await leftRunning(provider, 'normal', false, 100)
      const closed = vi.spyOn(f.handle, 'close')
      const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 300))
      try {
        if (how === 'the link was lost') {
          await f.lose()
          await f.meetAgain(false)
        } else {
          await f.quit()
          f.openAgain(false)
        }
        await idle()
        await f.later()
        expect(closed).not.toHaveBeenCalled()
        expect(f.told()).toEqual([])
        await f.says([])
        await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce())
        expect(f.resume).not.toHaveBeenCalled()
      } finally {
        await f.done()
      }
    },
  )

  it.each([
    ['is closed before it is met again', true],
    ['is only closed and opened again', false],
  ])(`is told once when BroCrew %s: ${provider}`, async (_what, lost) => {
    const f = await leftRunning(provider)
    try {
      if (lost) await f.lose()
      await f.quit()
      f.openAgain()
      await vi.waitFor(() => expect(f.told()).toEqual([SAID]))
      await f.later()
      expect(f.told()).toHaveLength(1)
    } finally {
      await f.done()
    }
  })

  it.each([
    ['met again', false],
    ['closed and opened again', true],
  ])(
    `goes on with the work it was given, its giver left alone, once %s: ${provider}`,
    async (_when, closed) => {
      const f = await leftRunning(provider, 'normal', true)
      try {
        if (closed) {
          await f.quit()
          f.openAgain()
        } else {
          await f.lose()
          await f.meetAgain()
        }
        await vi.waitFor(() => expect(f.told()).toEqual([SAID]))
        await f.later()
        expect(f.told()).toHaveLength(1)
        expect(f.itsGiverWasTold()).toEqual([])
      } finally {
        await f.done()
      }
    },
  )

  it(`takes a message that waited as BroCrew was closed: ${provider}`, async () => {
    const f = await leftRunning(provider)
    try {
      await f.queueWhilePaused('And the other folder?')
      await f.quit()
      f.openAgain()
      await vi.waitFor(() => expect(f.wentIn('And the other folder?')).toBe(1))
      await f.later()
      expect(f.wentIn('And the other folder?')).toBe(1)
      expect(f.told()).toEqual([SAID])
    } finally {
      await f.done()
    }
  })

  it(`with a turn cut too, waits for the person and hears it with their message: ${provider}`, async () => {
    const f = await leftRunning(provider, 'drop')
    try {
      await f.lose()
      await f.meetAgain()
      await f.later()
      await f.later()
      expect(f.told()).toHaveLength(0)
      expect(f.resume).not.toHaveBeenCalled()
      await f.send('Go on.')
      await vi.waitFor(() => expect(f.told()).toHaveLength(1))
    } finally {
      await f.done()
    }
  })
}
