import { afterEach, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.restoreAllMocks()
})

const WORDS = 'Water the fictional plants.'

/** A person queues a message for a busy conversation; it arrives, and its server's link is lost. */
async function whatWaitedAndArrived(provider: 'codex' | 'claude') {
  const f = fixture('normal', [], undefined, provider)
  const app = f.host()
  const sink = new RecordingSink('webContents:1')
  const [left, mayGoOn] = [deferredRelease(), deferredRelease()]
  try {
    const receiver = await create(app, sink, f.connection.id, undefined, provider)
    const handle = await f.start.mock.results[0]!.value
    const proto = Object.getPrototypeOf(handle) as { send: (...args: unknown[]) => Promise<void> }
    const send = proto.send
    const say = (text: string) =>
      executeRuntimeCommand(app, sink, { kind: 'send', sessionId: receiver, text })
    handle.holdNextTurn()
    await say('Look out of the window first.')
    await executeRuntimeCommand(app, sink, {
      kind: 'queueMessage',
      sessionId: receiver,
      text: WORDS,
    })
    const sent = vi.spyOn(proto, 'send').mockImplementationOnce(async function (
      this: unknown,
      ...args
    ) {
      left.release()
      await mayGoOn.promise
      return send.apply(this, args)
    })
    handle['machine'].completeTurn('completed')
    await left.promise
    f.loseTheLinkUnnoticed()
    mayGoOn.release()
    await new Promise((done) => setTimeout(done, 300))
    f.nextLink()
    await app.checkServerStatus(receiver, sink)
    await new Promise((done) => setTimeout(done, 1_000))
    await say('Any news?')
    await new Promise((done) => setTimeout(done, 1_500))
    return {
      times: sent.mock.calls.filter(([text]) => String(text).includes(WORDS)).length,
      endings: f.world.store
        .events(receiver)
        .flatMap(({ event }) =>
          event.type === 'message_unqueued' && event.text === WORDS ? [event.reason] : [],
        ),
    }
  } finally {
    mayGoOn.release()
    await app.recordOpenForQuit()
    await app.closeAll()
    f.close()
    await f.world.cleanUp()
  }
}

it.each(['codex', 'claude'] as const)(
  'a message a person queued goes once, and stands there as unconfirmed: %s',
  async (provider) => {
    expect(await whatWaitedAndArrived(provider)).toEqual({
      times: 1,
      endings: ['handover'],
    })
  },
)
