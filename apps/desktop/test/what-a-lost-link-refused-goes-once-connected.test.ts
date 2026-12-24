import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { create, fixture } from './lib/a-server-conversation'
import { aWindow } from './lib/a-window-on-a-host'
import { RecordingSink } from './lib/host-fixture'
import { fakeBridge } from './lib/session-store-double'

const SSH_SAID = 'client_loop: send disconnect: Broken pipe'

it.each(['codex', 'claude'] as const)(
  "ssh's own line goes once the conversation is connected again, and the request still waits: %s",
  async (provider) => {
    const f = fixture('drop', [], undefined, provider)
    const app = f.host()
    const sink = new RecordingSink('webContents:1')
    const window = aWindow(app, sink)
    const id = await create(app, sink, f.connection.id, undefined, provider)
    await window.look(id)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Work.' })
    const handle = await f.start.mock.results[0]!.value
    try {
      void handle
        .simulatePermission('may-it', {
          action: 'Fictional command',
          detail: 'touch fictional.txt',
          availableDecisions: ['allow', 'deny', 'cancel'],
        })
        .catch(() => {})
      await vi.waitFor(() => expect(sink.find('permission_request')?.id).toBe('may-it'))
      await new Promise<void>((resolve) => setImmediate(resolve))
      f.client.close(new Error(SSH_SAID))
      const state = () => window.get(id)?.meta?.liveness.state
      await vi.waitFor(() => expect(state()).toBe('disconnected'))
      await window.respondPermission(id, 'may-it', { outcome: 'allow' })
      expect(window.get(id)?.error).toBe(SSH_SAID)
      f.nextLink()
      await window.look(id, 'check-status')
      expect(state()).toBe('live')
      expect(window.get(id)?.error).toBeNull()
      expect(f.world.store.events(id).map(({ event }) => event.type)).not.toContain('user_decision')
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      await handle.close()
      f.close()
      await f.world.cleanUp()
    }
  },
)

it('a refusal in a conversation that stays connected stays as well', async () => {
  const bridge = fakeBridge()
  const window = createSessionStore(bridge)
  const id = (await window.create({ provider: 'codex' }))!
  window.noteSessionFailure(id, 'Fictional refusal.')
  bridge.__liveness(id, 'live', {})
  expect(window.get(id)?.error).toBe('Fictional refusal.')
  bridge.__liveness(id, 'disconnected' as never, {})
  expect(window.get(id)?.error).toBe('Fictional refusal.')
})
