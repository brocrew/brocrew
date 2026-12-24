import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const WORDS = 'Water the fictional plants.'

// The program still runs on a server that has not noticed the lost connection, so BroCrew meets it
// again after it is opened instead of starting it.
it.each([
  ['codex', false],
  ['codex', true],
  ['claude', false],
  ['claude', true],
] as const)(
  'a message that waited while everything was paused goes in once BroCrew is opened again: %s, a command left running: %s',
  async (provider, leftRunning) => {
    const made = fixture('normal', [], undefined, provider)
    const { store } = made.world
    let app = made.host()
    const sink = new RecordingSink('webContents:1')
    const command = (one: object) => executeRuntimeCommand(app, sink, one)
    const close = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    }
    try {
      const sessionId = await create(app, sink, made.connection.id, undefined, provider)
      const events = () => store.events(sessionId).map(({ event }) => event)
      const handle = await made.start.mock.results[0]!.value
      await command({ kind: 'send', sessionId, text: 'Look out of the window.' })
      await vi.waitFor(() => expect(events().some((one) => one.type === 'turn')).toBe(true))
      if (leftRunning) {
        handle.simulateBackgroundWork({ running: [{ id: 'one', description: 'npm run watch' }] })
        await vi.waitFor(() =>
          expect(events().some((one) => one.type === 'background_work')).toBe(true),
        )
      }
      await command({ kind: 'pause', act: 'pause' })
      await command({ kind: 'send', sessionId, text: WORDS })
      expect(store.messagesWaitingIn(sessionId)).toHaveLength(1)
      made.loseTheLinkUnnoticed()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      await close()

      const sent = vi.spyOn(handle, 'send')
      made.nextLink()
      app = made.host()
      await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce())
      expect(sent.mock.calls[0]![0]).toContain(WORDS)
      await app.checkServerStatus(sessionId, sink)
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(sent).toHaveBeenCalledOnce()
      expect(store.messagesWaitingIn(sessionId)).toEqual([])
      expect(made.start).toHaveBeenCalledOnce()
      expect(made.resume).not.toHaveBeenCalled()
    } finally {
      await close()
      made.close()
      await made.world.cleanUp()
    }
  },
)

// Archiving says that nothing starts the conversation, also while its server is away.
it.each(['codex', 'claude'] as const)(
  'a message that waited in a conversation archived meanwhile goes in only once it is restored: %s',
  async (provider) => {
    const made = fixture('normal', [], undefined, provider)
    const { store } = made.world
    let app = made.host()
    const sink = new RecordingSink('webContents:1')
    const command = (one: object) => executeRuntimeCommand(app, sink, one)
    const close = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    }
    try {
      const sessionId = await create(app, sink, made.connection.id, undefined, provider)
      await command({ kind: 'send', sessionId, text: 'Look out of the window.' })
      await vi.waitFor(() =>
        expect(store.events(sessionId).some(({ event }) => event.type === 'turn')).toBe(true),
      )
      await command({ kind: 'pause', act: 'pause' })
      await command({ kind: 'send', sessionId, text: WORDS })
      made.loseTheLinkUnnoticed()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      await close()

      app = made.host()
      await expect(command({ kind: 'archiveConversation', sessionId })).resolves.toMatchObject({
        done: true,
      })
      const send = vi.spyOn(FakeSessionHandle.prototype, 'send')
      made.nextLink()
      await app.checkServerStatus(sessionId, sink)
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(send).not.toHaveBeenCalled()
      expect(store.messagesWaitingIn(sessionId)).toHaveLength(1)

      await command({ kind: 'pause', act: 'resume' })
      await command({ kind: 'restoreConversation', sessionId })
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      expect(send.mock.calls[0]![0]).toContain(WORDS)
    } finally {
      await close()
      made.close()
      await made.world.cleanUp()
    }
  },
)
