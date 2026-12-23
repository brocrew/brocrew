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
      await app!.takeInAnswersFrom(f.connection.id)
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

it('takes in the answer of a conversation that is itself waiting for the check that replaces the program', async () => {
  const f = await answeredWhileClosed('codex')
  try {
    // Its own first question fails, so it asks for the check, which finds the server back.
    const check = vi.spyOn(f.door, 'ownStanding').mockImplementation(async () => {
      f.nextLink()
      await settled()
      await f.replaceTheProgram()
      return { offered: true, auth: { state: 'usable', login: 'account', expiresAt: null } }
    })
    f.open()
    await vi.waitFor(() => expect(f.answers()).toHaveLength(1))
    expect(check).toHaveBeenCalledOnce()
    expect(f.failedTurns()).toEqual([])
  } finally {
    await f.done()
  }
})
