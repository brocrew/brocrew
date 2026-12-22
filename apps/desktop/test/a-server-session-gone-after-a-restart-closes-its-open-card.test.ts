import { expect, it, vi } from 'vitest'
import { REQUEST_IS_OPEN } from '../src/shared/questions'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

// A turn on a server waits for a person's approval, and the link is lost. The server then loses
// the turn (it restarted), so nothing there can take the answer any more: the card ends with it,
// whether the app stayed open or restarted meanwhile.
it.each(['stayed open', 'restarted'] as const)(
  'an approval card ends once its server no longer has the turn (the app %s)',
  async (theApp) => {
    const made = fixture('approval')
    let app = made.host()
    const sink = new RecordingSink('fictional-window')
    try {
      const created = await executeRuntimeCommand(app, sink, {
        kind: 'createSession',
        provider: 'codex',
        profileId: 'brobot',
        connectionId: made.connection.id,
        model: 'fake-codex-a',
        reasoningEffort: 'medium',
      })
      const { sessionId } = created as { sessionId: string }
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
      await vi.waitFor(() => expect(sink.find('permission_request')).toBeDefined())
      const openCards = () =>
        made.world.store.routedRequestsOf(sessionId).filter((one) => REQUEST_IS_OPEN[one.state])
      expect(openCards()).toHaveLength(1)

      if (theApp === 'restarted') {
        await app.recordOpenForQuit()
        await app.closeAll()
        made.nextLink(true)
        app = made.host()
      } else {
        made.client.close()
        await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
        made.nextLink(true)
      }
      const checked = await executeRuntimeCommand(app, sink, {
        kind: 'look',
        sessionId,
        checkStatus: true,
      })
      expect(checked).toMatchObject({ liveness: { state: 'ended' } })
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(sessionId)).toBeNull())
      expect(openCards()).toEqual([])
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    }
  },
  30_000,
)
