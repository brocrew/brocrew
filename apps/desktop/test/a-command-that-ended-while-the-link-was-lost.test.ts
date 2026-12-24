import { expect, it, vi } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { applyEvent, createTranscript, type ToolItem } from '../src/renderer/src/lib/transcript'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const COMMAND = { type: 'tool_call', id: 'command', name: 'Bash', summary: 'date' } as const
const RESULT = { type: 'tool_result', id: 'command', ok: true, summary: 'It ended.' } as const
const SAID = {
  type: 'assistant_message',
  text: 'The command ended.',
  messageId: 'said',
} as const

/** A turn on a server whose command runs when the link is lost and the server never notices. */
async function cutOff(provider: 'codex' | 'claude') {
  const made = fixture('drop', [], undefined, provider)
  let app = made.host()
  let sink = new RecordingSink('webContents:1')
  const id = await create(app, sink, made.connection.id, undefined, provider)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Run it.' })
  const handle = await made.start.mock.results[0]!.value
  const sent = vi.spyOn(handle, 'send')
  const push = (event: RuntimeEvent) => handle['push'](event)
  const events = () => made.world.store.events(id).map(({ event }) => event)
  const count = (type: RuntimeEvent['type']) => events().filter((one) => one.type === type).length
  push(COMMAND)
  await vi.waitFor(() => expect(count('tool_call')).toBe(1))
  // Its server has heard that the command was taken before the link is lost.
  await new Promise<void>((resolve) => setImmediate(resolve))
  made.loseTheLinkUnnoticed()
  await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
  return {
    ...made,
    handle,
    push,
    events,
    count,
    /** The command's row as a window draws it from the record. */
    row: () => {
      const state = createTranscript()
      for (const { event, at } of made.world.store.events(id)) applyEvent(state, event, at)
      return state.items.find((item): item is ToolItem => item.kind === 'tool')!
    },
    quit: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    },
    openAgain: () => {
      app = made.host(true)
      sink = new RecordingSink('webContents:2')
    },
    meetAgain: async () => {
      await new Promise<void>((resolve) => setImmediate(resolve))
      made.nextLink()
      await app.checkServerStatus(id, sink)
    },
    done: async () => {
      expect(sent).not.toHaveBeenCalled()
      await app.recordOpenForQuit()
      await app.closeAll()
      await handle.close()
      made.close()
      await made.world.cleanUp()
    },
  }
}

for (const provider of ['codex', 'claude'] as const) {
  it(`shows how it ended once met again, the turn still running: ${provider}`, async () => {
    const f = await cutOff(provider)
    try {
      f.push(RESULT)
      f.push(SAID)
      await f.meetAgain()
      expect(f.row()).toMatchObject({ result: { ok: true } })
      expect(f.count('tool_result')).toBe(1)
      expect(f.count('assistant_message')).toBe(1)
      await f.handle.interrupt()
      await vi.waitFor(() => expect(f.count('turn')).toBe(1))
      expect(f.row().unfinished).toBeFalsy()
      expect(f.count('tool_call')).toBe(1)
    } finally {
      await f.done()
    }
  })

  it.each([false, true])(
    `shows how it ended when the whole turn is over: ${provider}, BroCrew closed meanwhile: %s`,
    async (closed) => {
      const f = await cutOff(provider)
      try {
        f.push(RESULT)
        f.push(SAID)
        await f.handle.interrupt()
        if (closed) {
          await f.quit()
          f.openAgain()
        }
        await f.meetAgain()
        await vi.waitFor(() => expect(f.count('turn')).toBe(1))
        expect(f.row()).toMatchObject({ result: { ok: true } })
        expect(f.row().unfinished).toBeFalsy()
        const order = f.events().map((event) => event.type)
        expect(
          order.filter((type) =>
            ['tool_call', 'tool_result', 'assistant_message', 'turn'].includes(type),
          ),
        ).toEqual(['tool_call', 'tool_result', 'assistant_message', 'turn'])
      } finally {
        await f.done()
      }
    },
  )

  it(`shows a turn it began by itself meanwhile, with its answer: ${provider}`, async () => {
    const f = await cutOff(provider)
    try {
      f.push(RESULT)
      await f.handle.interrupt()
      // Its words outside a turn begin one.
      f.push(SAID)
      f.push({ type: 'turn', state: 'completed' })
      f.push({ type: 'status', state: 'idle' })
      await f.meetAgain()
      await vi.waitFor(() => expect(f.count('turn')).toBe(2))
      expect(f.count('provider_turn')).toBe(1)
      expect(f.events().filter((event) => event.type === 'assistant_message')).toEqual([
        expect.objectContaining({ text: SAID.text }),
      ])
    } finally {
      await f.done()
    }
  })

  it(`still says that a command stopped with its turn did not finish: ${provider}`, async () => {
    const f = await cutOff(provider)
    try {
      await f.handle.interrupt()
      await f.meetAgain()
      await vi.waitFor(() => expect(f.count('turn')).toBe(1))
      expect(f.row()).toMatchObject({ unfinished: true, result: null })
    } finally {
      await f.done()
    }
  })
}
