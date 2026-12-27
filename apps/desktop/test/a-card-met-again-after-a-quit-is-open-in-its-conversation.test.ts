import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { PermissionItem, ToolItem } from '../src/renderer/src/lib/transcript'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import type { ProviderAnswerAck, ResumedSession } from '../src/shared/runtime-ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { fakeBridge } from './lib/session-store-double'

it.each(['codex', 'claude'] as const)(
  'a permission and a command that outlast a quit are still open in the conversation: %s',
  async (provider) => {
    const f = fixture('drop', [], undefined, provider)
    let app = f.host()
    let sink = new RecordingSink('webContents:1')
    // Another conversation shares the server, and is let go of first.
    const other = await create(app, sink, f.connection.id, {}, provider)
    const id = await create(app, sink, f.connection.id, {}, provider)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Look around.' })
    const [another, handle] = await Promise.all(f.start.mock.results.map((one) => one.value))
    try {
      handle['push']({ type: 'tool_call', id: 'command', name: 'Bash', summary: 'sleep' })
      const decision = handle.simulatePermission('may-it', {
        action: 'Fictional command',
        detail: 'touch fictional.txt',
        availableDecisions: ['allow', 'deny', 'cancel'],
      })
      await vi.waitFor(() => expect(sink.find('permission_request')?.id).toBe('may-it'))
      await app.recordOpenForQuit()
      await app.closeAll()
      for (const one of [id, other])
        expect(f.world.store.events(one).map(({ event }) => event.type)).not.toContain('error')
      f.close()
      f.nextLink()
      app = f.host()
      sink = new RecordingSink('webContents:2')
      await vi.waitFor(async () => {
        const { liveness } = await app.checkServerStatus(id, sink)
        expect(liveness.state).not.toBe('disconnected')
      })
      const bridge = fakeBridge()
      bridge.look = async (input) =>
        (await executeRuntimeCommand(app, sink, { kind: 'look', ...input })) as ResumedSession
      bridge.respondPermission = async (input) =>
        (await executeRuntimeCommand(app, sink, {
          kind: 'respondPermission',
          ...input,
        })) as ProviderAnswerAck
      const window = createSessionStore(bridge)
      await window.look(id)
      const items = () => window.get(id)!.transcript.items
      const card = items().find((item): item is PermissionItem => item.kind === 'permission')
      expect(card).toMatchObject({ request: { id: 'may-it' }, outcome: null, note: null })
      const row = items().find((item): item is ToolItem => item.kind === 'tool')
      expect(row).toMatchObject({ result: null })
      expect(row!.unfinished).toBeFalsy()
      await window.respondPermission(id, 'may-it', { outcome: 'allow' })
      expect(await decision).toMatchObject({ outcome: 'allow' })
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      await Promise.all([another.close(), handle.close()])
      f.close()
      await f.world.cleanUp()
    }
  },
)
