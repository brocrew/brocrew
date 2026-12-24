import { expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { REQUEST_IS_OPEN } from '../src/shared/questions'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

it.each(['codex', 'claude'] as const)(
  'a question an agent on a server asked with BroCrew waits through a quit, once, and takes an answer: %s',
  async (provider) => {
    const f = fixture('drop', [], undefined, provider)
    let app = f.host()
    let sink = new RecordingSink('webContents:1')
    const id = await create(app, sink, f.connection.id, undefined, provider)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Bake.' })
    const handle = await f.start.mock.results[0]!.value
    const waiting = () =>
      f.world.store
        .routedRequestsOf(id)
        .filter(({ state }) => REQUEST_IS_OPEN[state])
        .map(({ requestId }) => requestId)
    try {
      const said = await agentToolsFor(app, id)
        .tools.find((one) => one.name === 'ask_question')!
        .call({ who_answers: 'a-person', question: 'Which flour?', options: ['Rye', 'Wheat'] })
      expect(said.structured).toMatchObject({ outcome: 'ok' })
      const { question } = said.structured as { question: string }
      expect(waiting()).toEqual([question])
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      f.nextLink()
      app = f.host()
      sink = new RecordingSink('webContents:2')
      await vi.waitFor(async () => {
        const { liveness } = await app.checkServerStatus(id, sink)
        expect(liveness.state).not.toBe('disconnected')
      })
      expect(waiting()).toEqual([question])
      expect(
        await executeRuntimeCommand(app, sink, {
          kind: 'respondUserInput',
          sessionId: id,
          requestId: question,
          response: { kind: 'answer', answers: { answer: ['Rye'] } },
        }),
      ).toMatchObject({ outcome: 'taken' })
      expect(waiting()).toEqual([])
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      await handle.close()
      f.close()
      await f.world.cleanUp()
    }
  },
)
