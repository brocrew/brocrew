import { expect, it, vi } from 'vitest'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { THE_APPS_OWN_WORD } from '../src/renderer/src/lib/transcript-parts/lifecycle'
import type { SessionStore } from '../src/renderer/src/lib/session-store-contract'
import type { ResumedSession, SessionLiveness } from '../src/shared/runtime-ipc'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { deferredRelease } from './helpers/test-timing'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { fakeBridge } from './lib/session-store-double'

/** A window's session store, fed what the host sends that window's sink. */
function aWindow(app: RuntimeHost, sink: RecordingSink): SessionStore {
  const bridge = fakeBridge()
  bridge.look = async (input) =>
    (await executeRuntimeCommand(app, sink, { kind: 'look', ...input })) as ResumedSession
  bridge.startAndSend = async (input) =>
    (await executeRuntimeCommand(app, sink, {
      kind: 'startAndSend',
      ...input,
    })) as Awaited<ReturnType<typeof bridge.startAndSend>>
  bridge.stopLooking = async (input) => app.stopLooking(input.sessionId, sink.ownerId)
  const send = sink.send.bind(sink)
  sink.send = (message) => {
    send(message)
    bridge.__emit(message.sessionId, message.ordinal, message.event, message.at)
  }
  const sendLiveness = sink.sendLiveness.bind(sink)
  sink.sendLiveness = (message) => {
    sendLiveness(message)
    const { state, ...rest } = message.liveness
    bridge.__liveness(message.sessionId, state as 'live', rest as Partial<SessionLiveness>, message)
  }
  return createSessionStore(bridge)
}

const shown = (window: SessionStore, id: string) => ({
  state: window.get(id)?.meta?.liveness.state,
  open: window.isLive(id),
})

it.each(['codex', 'claude'] as const)(
  'a window left open on a %s conversation stopped while out of reach shows what a fresh one shows once its server is back',
  async (provider) => {
    let window: SessionStore | undefined
    const f = await stoppedWhileOutOfReach(false, {
      provider,
      watching: async (app, sink, id) => {
        window = aWindow(app, sink)
        expect(await window.look(id)).toBe(id)
        expect(window.isLive(id)).toBe(true)
      },
    })
    try {
      const id = f.id
      const aFreshOne = async (name: string) => {
        const fresh = aWindow(f.app, new RecordingSink(name))
        expect(await fresh.look(id)).toBe(id)
        return shown(fresh, id)
      }
      // Still out of reach.
      expect(shown(window!, id)).toEqual(await aFreshOne('opened-during-the-outage'))
      f.made.nextLink(false)
      await window!.look(id, 'check-status')
      expect(shown(window!, id)).toEqual(await aFreshOne('opened-once-it-is-back'))
      expect(shown(window!, id).state).not.toBe('disconnected')
      const sent = await window!.startAndSend(id, 'After.', [])
      expect(sent?.sent).toBe(true)
      await vi.waitFor(() => expect(f.turns()).toHaveLength(2), { timeout: 3_000 })
    } finally {
      await f.done()
    }
  },
  30_000,
)

it.each(['codex', 'claude'] as const)(
  'a window that opened a %s conversation from its record shows it as ended once its server answers without it',
  async (provider) => {
    const f = fixture('drop', [], undefined, provider)
    const original = f.host()
    const oldWindow = new RecordingSink('old-window')
    const id = await create(original, oldWindow, f.connection.id, undefined, provider)
    await executeRuntimeCommand(original, oldWindow, { kind: 'send', sessionId: id, text: 'Go.' })
    await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
    await original.recordOpenForQuit()
    await original.closeAll()
    // The server was started again and answers late: it no longer has the conversation.
    f.nextLink(true)
    const reply = deferredRelease()
    const asked = vi.fn(async () => await reply.promise)
    f.holdStatusReply(asked)
    const app = f.host()
    try {
      await vi.waitFor(() => expect(asked).toHaveBeenCalled())
      const window = aWindow(app, new RecordingSink('restored-window'))
      expect(await window.look(id)).toBe(id)
      expect(shown(window, id)).toEqual({ state: 'disconnected', open: false })
      reply.release()
      await vi.waitFor(() => expect(shown(window, id)).toEqual({ state: 'ended', open: false }))
      // The page is read again and marks the turn that got no answer.
      await vi.waitFor(() =>
        expect(JSON.stringify(window.get(id)?.control.items)).toContain(
          `turn failed — ${THE_APPS_OWN_WORD}`,
        ),
      )
    } finally {
      reply.release()
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    }
  },
)
