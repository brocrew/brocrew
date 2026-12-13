import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

it.each(['drop', 'restart', 'finished while away', 'answer in flight'] as const)(
  'records gap tool calls once and in order after %s',
  async (how) => {
    const f = fixture('drop')
    let app = f.host()
    let closeProvider: (() => Promise<void>) | undefined
    const sink = new RecordingSink('original-window')
    const id = await create(app, sink, f.connection.id)
    const tools = () =>
      f.world.store
        .events(id)
        .map(({ event }) => event)
        .filter(
          (event) =>
            (event.type === 'tool_call' || event.type === 'tool_result') &&
            event.id.startsWith('gap-'),
        )
    try {
      await executeRuntimeCommand(app, sink, {
        kind: 'send',
        sessionId: id,
        text: 'Work through the interruption.',
      })
      const handle = await f.start.mock.results[0]!.value
      closeProvider = () => handle.close()
      const sent = vi.spyOn(handle, 'send')
      handle['push']({ type: 'tool_call', id: 'gap-before', name: 'Bash', summary: 'before drop' })
      handle['push']({ type: 'tool_result', id: 'gap-before', ok: true, summary: 'before result' })
      await vi.waitFor(() => expect(tools()).toHaveLength(2))
      if (how === 'answer in flight') {
        const delivery = app['eventDelivery']
        const deliver = delivery.deliver.bind(delivery)
        const lost = vi.spyOn(delivery, 'deliver').mockImplementation((session, event) => {
          if (event.type !== 'assistant_message') deliver(session, event)
        })
        handle['push']({
          type: 'assistant_message',
          text: 'Gap work complete.',
          messageId: 'gap-answer',
        })
        await vi.waitFor(() =>
          expect(lost).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ type: 'assistant_message' }),
          ),
        )
        lost.mockRestore()
      }
      if (how !== 'drop' && how !== 'answer in flight') {
        await app.recordOpenForQuit()
        await app.closeAll()
        f.client.close()
        await new Promise<void>((resolve) => setImmediate(resolve))
      } else {
        f.client.close()
        await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      }
      handle['push']({
        type: 'tool_call',
        id: 'gap-during',
        name: 'Bash',
        summary: 'command during gap',
      })
      if (how === 'drop') handle['push']({ type: 'status', state: 'waiting_permission' })
      if (how === 'finished while away' || how === 'answer in flight') {
        handle['push']({ type: 'tool_result', id: 'gap-during', ok: true, summary: 'gap result' })
        if (how === 'finished while away')
          handle['push']({
            type: 'assistant_message',
            text: 'Gap work complete.',
            messageId: 'gap-answer',
          })
        await handle.interrupt()
      }
      // Join the server's event pump before a fresh link is attached.
      await new Promise<void>((resolve) => setImmediate(resolve))
      f.nextLink()
      if (how !== 'drop' && how !== 'answer in flight') app = f.host(true)
      const later =
        how === 'drop' || how === 'answer in flight' ? sink : new RecordingSink('later-window')
      await app.checkServerStatus(id, later)
      if (how !== 'finished while away' && how !== 'answer in flight') {
        handle['push']({ type: 'tool_result', id: 'gap-during', ok: true, summary: 'gap result' })
      }
      await vi.waitFor(() =>
        expect(tools()).toEqual([
          expect.objectContaining({ type: 'tool_call', id: 'gap-before', summary: 'before drop' }),
          expect.objectContaining({
            type: 'tool_result',
            id: 'gap-before',
            summary: 'before result',
          }),
          expect.objectContaining({
            type: 'tool_call',
            id: 'gap-during',
            summary: 'command during gap',
          }),
          expect.objectContaining({ type: 'tool_result', id: 'gap-during', summary: 'gap result' }),
        ]),
      )
      await app.checkServerStatus(id, later)
      expect(tools()).toHaveLength(4)
      if (how === 'drop')
        expect(
          f.world.store
            .events(id)
            .filter(({ event }) => event.type === 'status' && event.state === 'waiting_permission'),
        ).toHaveLength(1)
      if (how === 'finished while away' || how === 'answer in flight') {
        const events = f.world.store.events(id).map(({ event }) => event)
        expect(
          events.filter(
            (event) => event.type === 'assistant_message' && event.messageId === 'gap-answer',
          ),
        ).toHaveLength(1)
        expect(events.filter((event) => event.type === 'turn')).toHaveLength(1)
        expect(
          events.filter((event) => event.type === 'status' && event.state === 'ended'),
        ).toHaveLength(1)
        expect(
          events.findIndex(
            (event) => event.type === 'assistant_message' && event.messageId === 'gap-answer',
          ),
        ).toBeLessThan(events.findIndex((event) => event.type === 'turn'))
      }
      expect(f.start).toHaveBeenCalledOnce()
      expect(f.resume).not.toHaveBeenCalled()
      expect(sent).not.toHaveBeenCalled()
      await handle.close()
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      await closeProvider?.()
      f.close()
      await f.world.cleanUp()
    }
  },
)
