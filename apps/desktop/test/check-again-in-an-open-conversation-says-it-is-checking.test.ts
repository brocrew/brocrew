import { expect, it, vi } from 'vitest'
import { NO_ANSWER_IN_TIME } from '@brobot2/shared/remote-server'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const says = (liveness: object | undefined) => {
  const { state, checking, detail } = { ...liveness } as Record<string, unknown>
  return { state, checking, detail }
}
const CHECKING = { state: 'disconnected', checking: true, detail: undefined }

/** An open conversation whose turn runs on when its link to the server is lost. */
async function disconnected() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  const made = fixture('drop')
  const app = made.host()
  const sink = new RecordingSink('webContents:1')
  const id = await create(app, sink, made.connection.id)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Keep working.' })
  await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
  const handle = await made.start.mock.results[0]!.value
  const sent = vi.spyOn(handle, 'send')
  made.client.close()
  await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
  const checkAgain = () =>
    executeRuntimeCommand(app, sink, {
      kind: 'look',
      sessionId: id,
      checkStatus: true,
    }) as Promise<{
      liveness: object
    }>
  const done = async () => {
    vi.useRealTimers()
    expect(sent).not.toHaveBeenCalled()
    await app.recordOpenForQuit()
    await app.closeAll()
    await handle.close()
    made.close()
    await made.world.cleanUp()
  }
  return { ...made, app, sink, id, checkAgain, done, last: () => says(sink.liveness.at(-1)) }
}

it('says it is checking from the press until its server has answered', async () => {
  const f = await disconnected()
  const reply = deferredRelease()
  try {
    f.nextLink()
    f.holdStatusReply(() => reply.promise)
    const pressed = f.checkAgain()
    await vi.waitFor(() => expect(f.last()).toEqual(CHECKING))
    reply.release()
    expect(says((await pressed).liveness)).toEqual({
      state: 'live',
      checking: undefined,
      detail: undefined,
    })
    expect(f.last()).toMatchObject({ state: 'live', checking: undefined })
    f.expectOriginalTurn(f.id)
  } finally {
    reply.release()
    await f.done()
  }
})

it('says why once its server could not be asked, and can be checked again', async () => {
  const f = await disconnected()
  try {
    const answered = says((await f.checkAgain()).liveness)
    expect(f.sink.liveness.map(says)).toContainEqual(CHECKING)
    expect(answered).toMatchObject({ state: 'disconnected', checking: undefined })
    expect(answered.detail).toEqual(expect.any(String))
    expect(f.last()).toEqual(answered)
    f.nextLink()
    expect(says((await f.checkAgain()).liveness)).toMatchObject({
      state: 'live',
      detail: undefined,
    })
  } finally {
    await f.done()
  }
})

it('stops saying so after the time any answer of a server is waited for', async () => {
  const f = await disconnected()
  const reply = deferredRelease()
  try {
    f.nextLink()
    f.holdStatusReply(() => reply.promise)
    const pressed = f.checkAgain()
    await vi.waitFor(() => expect(f.last()).toEqual(CHECKING))
    vi.advanceTimersByTime(30_000)
    expect(f.last()).toEqual({
      state: 'disconnected',
      checking: undefined,
      detail: NO_ANSWER_IN_TIME,
    })
    reply.release()
    expect(says((await pressed).liveness)).toMatchObject({ state: 'live', detail: undefined })
  } finally {
    reply.release()
    await f.done()
  }
})

it.each(['answers', 'is out of reach'] as const)(
  'says so for a press while the app checks by itself, until its server %s',
  async (how) => {
    const f = await disconnected()
    const reply = deferredRelease()
    try {
      f.nextLink()
      const asked = vi.fn(() => reply.promise)
      f.holdStatusReply(asked)
      vi.advanceTimersByTime(30_000)
      await vi.waitFor(() => expect(asked).toHaveBeenCalled())
      expect(f.sink.liveness.map(says)).not.toContainEqual(CHECKING)
      expect(says((await f.checkAgain()).liveness)).toEqual(CHECKING)
      expect(f.last()).toEqual(CHECKING)
      if (how === 'answers') reply.release()
      else f.close()
      await vi.waitFor(() => expect(f.last().checking).toBeUndefined())
      expect(f.last().state).toBe(how === 'answers' ? 'live' : 'disconnected')
    } finally {
      reply.release()
      await f.done()
    }
  },
)
