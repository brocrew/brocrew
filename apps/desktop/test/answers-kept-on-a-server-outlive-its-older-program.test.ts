import { afterEach, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

/** The agent answers while the app is closed, and its server is out of reach as the app opens. */
async function answeredWhileClosed(provider: 'codex' | 'claude') {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const f = fixture('drop', [], undefined, provider)
  const first = f.host()
  const sink = new RecordingSink('first-window')
  const id = await create(first, sink, f.connection.id, undefined, provider)
  await executeRuntimeCommand(first, sink, { kind: 'send', sessionId: id, text: 'Keep working.' })
  await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
  const handle = await f.start.mock.results[0]!.value
  await first.recordOpenForQuit()
  await first.closeAll()
  f.close()
  await settled()
  handle['push']({ type: 'assistant_message', text: 'All done.', messageId: 'kept-answer' })
  await handle.interrupt()
  await settled()
  const events = () => f.world.store.events(id).map(({ event }) => event)
  let app: ReturnType<typeof f.host> | undefined
  return {
    ...f,
    open: () => (app = f.host(true)),
    /** A check that finds an older program there: the app takes in its answers, then replaces it. */
    replaceTheProgram: async () => {
      await app!.takeInAnswersFrom(f.connection.id).done
      f.nextLink(true)
      return null
    },
    answers: () =>
      events().filter(
        (event) => event.type === 'assistant_message' && event.messageId === 'kept-answer',
      ),
    failedTurns: () =>
      events().filter((event) => event.type === 'turn' && event.state === 'failed'),
    done: async () => {
      await app?.recordOpenForQuit()
      await app?.closeAll()
      await handle.close()
      f.close()
      await f.world.cleanUp()
    },
  }
}

it.each(['codex', 'claude'] as const)(
  'takes in the answer a %s conversation has on its server before the program there is replaced',
  async (provider) => {
    const f = await answeredWhileClosed(provider)
    try {
      f.open()
      await settled()
      f.nextLink()
      await f.replaceTheProgram()
      vi.advanceTimersByTime(30_000)
      await vi.waitFor(() => expect(f.answers()).toHaveLength(1))
      expect(f.failedTurns()).toEqual([])
    } finally {
      await f.done()
    }
  },
)

it.each(['codex', 'claude'] as const)(
  'knows that a %s conversation still has its answer there until it is in the record',
  async (provider) => {
    const f = await answeredWhileClosed(provider)
    try {
      const app = f.open()
      await settled()
      f.nextLink()
      f.holdReconnectReply(async () => f.close())
      const first = app.takeInAnswersFrom(f.connection.id)
      expect(first.lacking.size).toBe(1)
      expect(await first.done).toBe(true)
      expect(first.lacking.size).toBe(1)
      expect(first.refused()).toBe(false)
      expect(f.answers()).toEqual([])

      f.holdReconnectReply(() => Promise.reject(new Error('A fictional refusal.')))
      f.nextLink()
      const refusing = app.takeInAnswersFrom(f.connection.id)
      expect(await refusing.done).toBe(true)
      expect(refusing.lacking.size).toBe(1)
      expect(refusing.refused()).toBe(true)

      f.holdReconnectReply(async () => {})
      const full = vi.spyOn(f.world.store, 'append').mockImplementation(() => {
        throw Object.assign(new Error('Fictional: the disk is full.'), { code: 'SQLITE_FULL' })
      })
      f.nextLink()
      const unwritten = app.takeInAnswersFrom(f.connection.id)
      expect(await unwritten.done).toBe(true)
      expect(unwritten.lacking.size).toBe(1)
      expect(unwritten.refused()).toBe(false)
      full.mockRestore()

      f.nextLink()
      const second = app.takeInAnswersFrom(f.connection.id)
      expect(await second.done).toBe(true)
      expect(second.lacking.size).toBe(0)
      await vi.waitFor(() => expect(f.answers()).toHaveLength(1))
    } finally {
      await f.done()
    }
  },
)

it('takes in the answer of a conversation that is itself waiting for the check that replaces the program', async () => {
  const f = await answeredWhileClosed('codex')
  try {
    // Its own first question fails, so it asks for the check, which finds the server back.
    const check = vi.fn(async () => {
      f.nextLink()
      await settled()
      await f.replaceTheProgram()
      return {
        offered: true,
        auth: { state: 'usable', login: 'account', expiresAt: null },
      } as const
    })
    // One check of a server at a time: a second ask joins the one running.
    let running: ReturnType<typeof check> | undefined
    vi.spyOn(f.door, 'ownStanding').mockImplementation(() => (running ??= check()))
    f.open()
    await vi.waitFor(() => expect(f.answers()).toHaveLength(1))
    expect(check).toHaveBeenCalledOnce()
    expect(f.failedTurns()).toEqual([])
  } finally {
    await f.done()
  }
})

it.each(['codex', 'claude'] as const)(
  'meets open %s conversations again as soon as the check that replaced the program has its answer',
  async (provider) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fixture('normal', [], undefined, provider)
    const app = f.host()
    const sink = new RecordingSink('fictional-window')
    const ids = [
      await create(app, sink, f.connection.id, undefined, provider),
      await create(app, sink, f.connection.id, undefined, provider),
    ]
    const says = (id: string) =>
      sink.livenessMessages.filter((one) => one.sessionId === id).at(-1)?.liveness.state
    let checkAnswers = (): void => {}
    const standing = new Promise<void>((done) => (checkAnswers = done)).then(
      () =>
        ({ offered: true, auth: { state: 'usable', login: 'account', expiresAt: null } }) as const,
    )
    const checks = vi.spyOn(f.door, 'ownStanding').mockReturnValue(standing)
    try {
      expect(await app.takeInAnswersFrom(f.connection.id).done).toBe(false)
      f.nextLink(true)
      await vi.waitFor(() => expect(ids.map(says)).toEqual(['disconnected', 'disconnected']))
      await settled()
      expect(ids.map(says)).toEqual(['disconnected', 'disconnected'])

      checkAnswers()
      await vi.waitFor(() => expect(app.sessionIds).toEqual([]))
      expect(checks).toHaveBeenCalledOnce()

      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: ids[0]!, text: 'Go on.' })
      expect(
        f.world.store.events(ids[0]!).filter(({ event }) => event.type === 'user_turn'),
      ).toHaveLength(1)
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    }
  },
)
