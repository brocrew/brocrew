import { afterEach, expect, it, vi } from 'vitest'
import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { deferredRelease } from './helpers/test-timing'
import { ITS_SERVER_LOST_ITS_TURN } from '../src/shared/work-reconciliation'

afterEach(() => vi.useRealTimers())

it.each(['direct request', 'repair'] as const)(
  'starts no more recovery work when Quit begins during the %s',
  async (step) => {
    const f = await dropped()
    const entered = deferredRelease()
    const reply = deferredRelease()
    const server = vi.spyOn(f.door, 'serverFor')
    const repair = vi.spyOn(f.door, 'ownStanding')
    if (step === 'direct request') {
      vi.spyOn(f.nextLink(), 'ask').mockImplementationOnce(async () => {
        entered.release()
        await reply.promise
        throw new Error('The link failed after Quit began.')
      })
    } else {
      repair.mockImplementationOnce(async () => {
        entered.release()
        await reply.promise
        return {
          offered: true,
          auth: { state: 'usable', login: 'account', expiresAt: null },
        }
      })
    }
    try {
      const checked = f.app.checkServerStatus(f.id, f.sink)
      await entered.promise
      await f.app.recordOpenForQuit()
      const closing = f.app.closeAll()
      reply.release()
      await checked
      await closing
      expect(server).toHaveBeenCalledOnce()
      expect(repair).toHaveBeenCalledTimes(step === 'direct request' ? 0 : 1)
    } finally {
      reply.release()
      await f.done()
    }
  },
)

async function dropped(queueMessage = false) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const made = fixture('drop')
  const app = made.host()
  const sink = new RecordingSink('fictional-window')
  const id = await create(app, sink, made.connection.id)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Original turn.' })
  await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
  const handle = await made.start.mock.results[0]!.value
  if (queueMessage)
    await executeRuntimeCommand(app, sink, {
      kind: 'send',
      sessionId: id,
      text: 'The later message.',
    })
  made.client.close()
  await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
  return {
    ...made,
    app,
    sink,
    id,
    handle,
    async done() {
      await app.recordOpenForQuit()
      await app.closeAll()
      await handle.close()
      made.close()
      await made.world.cleanUp()
    },
  }
}

it.each(['timer', 'header'] as const)(
  'the %s check retries the connection after a failed repair, then reattaches without resending',
  async (how) => {
    const f = await dropped()
    const check = vi.spyOn(f.door, 'ownStanding').mockResolvedValue({
      offered: false,
      auth: { state: 'unknown', reason: 'Disconnected.', server: 'disconnected' },
    })
    const sent = vi.spyOn(f.handle, 'send')
    try {
      if (how === 'timer') {
        vi.advanceTimersByTime(30_000)
        await vi.waitFor(() => expect(check).toHaveBeenCalledOnce())
      } else {
        await executeRuntimeCommand(f.app, f.sink, {
          kind: 'look',
          sessionId: f.id,
          checkStatus: true,
        })
        expect(check).toHaveBeenCalledOnce()
      }
      expect(f.sink.liveness.at(-1)?.state).toBe('disconnected')
      check.mockImplementation(async () => {
        f.nextLink()
        return {
          offered: true,
          auth: { state: 'usable', login: 'account', expiresAt: null },
        }
      })
      if (how === 'timer') {
        vi.advanceTimersByTime(30_000)
        await vi.waitFor(() => expect(f.sink.liveness.at(-1)?.state).toBe('live'))
      } else {
        await expect(
          executeRuntimeCommand(f.app, f.sink, {
            kind: 'look',
            sessionId: f.id,
            checkStatus: true,
          }),
        ).resolves.toMatchObject({ liveness: { state: 'live' } })
      }
      expect(check).toHaveBeenCalledTimes(2)
      expect(check).toHaveBeenLastCalledWith(f.connection.id)
      expect(sent).not.toHaveBeenCalled()
      f.expectOriginalTurn(f.id)
    } finally {
      await f.done()
    }
  },
)

it('says under the header why the link failed, with what to try next', async () => {
  const f = await dropped()
  const reason = 'ssh: connect to host lan-box port 22: No route to host'
  const auth = { state: 'unknown', reason, server: 'cannot-connect', linkFailed: true } as const
  const check = vi.spyOn(f.door, 'ownStanding')
  const looked = () =>
    executeRuntimeCommand(f.app, f.sink, { kind: 'look', sessionId: f.id, checkStatus: true })
  try {
    check.mockResolvedValue({ offered: false, auth: { ...auth, hint: 'Allow it in Settings.' } })
    await expect(looked()).resolves.toMatchObject({
      liveness: { state: 'disconnected', detail: `${reason}. Allow it in Settings.` },
    })
    check.mockResolvedValue({ offered: false, auth })
    await expect(looked()).resolves.toMatchObject({ liveness: { detail: reason } })
  } finally {
    await f.done()
  }
})

it('reattaches to a reachable older host without making readiness a prerequisite', async () => {
  const f = await dropped()
  const check = vi.spyOn(f.door, 'ownStanding').mockResolvedValue({
    offered: false,
    auth: {
      state: 'unknown',
      reason: 'An older version of the agent host is still running a turn.',
    },
  })
  try {
    f.nextLink()
    await expect(
      executeRuntimeCommand(f.app, f.sink, {
        kind: 'look',
        sessionId: f.id,
        checkStatus: true,
      }),
    ).resolves.toMatchObject({ liveness: { state: 'live' } })
    expect(check).not.toHaveBeenCalled()
    f.expectOriginalTurn(f.id)
  } finally {
    await f.done()
  }
})

it('ends a turn lost with the agent host and sends the queued message once', async () => {
  const f = await dropped(true)
  const providerSends = vi.spyOn(FakeSessionHandle.prototype, 'send')
  try {
    f.nextLink(true)
    await executeRuntimeCommand(f.app, f.sink, {
      kind: 'look',
      sessionId: f.id,
      checkStatus: true,
    })
    expect(f.sink.find('turn')).toMatchObject({
      type: 'turn',
      state: 'failed',
      wordOf: 'this-app',
      providerFailure: { message: ITS_SERVER_LOST_ITS_TURN },
    })
    await vi.waitFor(() => {
      const turns = f.world.store.events(f.id).filter(({ event }) => event.type === 'user_turn')
      expect(turns).toHaveLength(2)
    })
    const turns = f.world.store.events(f.id).filter(({ event }) => event.type === 'user_turn')
    expect(
      turns.filter(({ event }) => JSON.stringify(event).includes('Original turn.')),
    ).toHaveLength(1)
    expect(
      turns.filter(({ event }) => JSON.stringify(event).includes('The later message.')),
    ).toHaveLength(1)
    await vi.waitFor(() => expect(f.world.store.theOpenTurn(f.id)).toBeNull())
    expect((await f.app.look(f.id, f.sink, false)).liveness.state).not.toBe('disconnected')
    const answers = () =>
      f.world.store.events(f.id).filter(({ event }) => event.type === 'assistant_message')
    expect(
      answers().filter(({ event }) => JSON.stringify(event).includes('The later message.')),
    ).toHaveLength(1)
    expect(
      answers().filter(({ event }) => JSON.stringify(event).includes('Original turn.')),
    ).toHaveLength(0)
    expect(
      providerSends.mock.calls.filter(([text]) => text.includes('The later message.')),
    ).toHaveLength(1)
    expect(
      providerSends.mock.calls.filter(([text]) => text.includes('Original turn.')),
    ).toHaveLength(0)
    await executeRuntimeCommand(f.app, f.sink, {
      kind: 'send',
      sessionId: f.id,
      text: 'A fresh message.',
    })
    await vi.waitFor(() => {
      expect(
        answers().filter(({ event }) => JSON.stringify(event).includes('A fresh message.')),
      ).toHaveLength(1)
      expect(f.world.store.theOpenTurn(f.id)).toBeNull()
    })
  } finally {
    providerSends.mockRestore()
    await f.done()
  }
})
