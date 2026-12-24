import { afterEach, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.restoreAllMocks()
})

it.each(['codex', 'claude'] as const)(
  'tells an agent that its words may have arrived when the link is lost on their way: %s',
  async (provider) => {
    const f = fixture('normal', [], undefined, provider)
    const app = f.host()
    const sink = new RecordingSink('fictional-window')
    const [arrived, mayGoOn] = [deferredRelease(), deferredRelease()]
    try {
      const asker = await create(app, sink, f.connection.id, undefined, provider)
      const there = await create(app, sink, f.connection.id, undefined, provider)
      const handle = await f.start.mock.results[1]!.value
      const send = handle.send.bind(handle)
      const taken = vi.spyOn(handle, 'send').mockImplementationOnce(async (...args: unknown[]) => {
        arrived.release()
        await mayGoOn.promise
        return send(...args)
      })
      const sending = agentToolsFor(app, asker)
        .tools.find((one) => one.name === 'message_agent')!
        .call({ agent: there, text: 'Water the fictional plants.' })
      await arrived.promise
      f.loseTheLinkUnnoticed()
      const said = await sending
      mayGoOn.release()
      expect(said.structured).toMatchObject({ outcome: 'refused', rail: 'that-server-may-have-it' })
      expect(said.text).toContain(
        'it may have arrived. Look at the conversation before you send it again.',
      )
      expect(said.text).not.toContain('nothing was done')
      expect(said.text).not.toContain('would be refused again')
      expect(taken).toHaveBeenCalledOnce()
    } finally {
      mayGoOn.release()
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    }
  },
)
