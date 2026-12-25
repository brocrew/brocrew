import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeProcessExit, FakeRuntime } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

// A fictional Codex conversation on a server; its program there outlives the app's quit.
let warnings: string[]
let realWarn: typeof console.warn

beforeEach(() => {
  warnings = []
  realWarn = console.warn
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
})

afterEach(() => {
  console.warn = realWarn
})

it.each(['idle', 'working', 'idle, its link lost', 'working, its link lost'] as const)(
  "the app's quit lets go of a conversation on a server (%s) without waiting for its program there",
  async (state) => {
    const made = fixture('normal')
    const exit = new FakeProcessExit()
    made.start.mockImplementation(async (options) => {
      const handle = await FakeRuntime.prototype.start.call(made.fake, options)
      handle.awaitProcessExit = () => exit.exited
      if (state.startsWith('working')) handle.holdNextTurn()
      return handle
    })
    const app = made.host()
    const sink = new RecordingSink('fictional-window')
    const id = await create(app, sink, made.connection.id)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'A turn.' })
    if (state.startsWith('working'))
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
    else await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
    if (state.endsWith('its link lost')) {
      made.client.close()
      await vi.waitFor(() =>
        expect(sink.liveness.map((one) => one.state)).toContain('disconnected'),
      )
    }
    try {
      await app.recordOpenForQuit()
      const started = Date.now()
      await app.closeAll()
      expect(warnings.join('\n')).not.toMatch(/had not confirmed termination|did not confirm/)
      expect(Date.now() - started).toBeLessThan(2_000)
      // The program there was never asked to end.
      expect(exit.isConfirmed).toBe(false)
    } finally {
      exit.confirm()
      made.close()
      await made.world.cleanUp()
    }
  },
  30_000,
)

it('a quit writes no failure into any of the conversations that share a server', async () => {
  const made = fixture('normal')
  const app = made.host()
  const sink = new RecordingSink('fictional-window')
  const ids = [
    await create(app, sink, made.connection.id),
    await create(app, sink, made.connection.id),
    await create(app, sink, made.connection.id),
  ]
  for (const id of ids)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'A turn.' })
  await vi.waitFor(() =>
    expect(ids.map((id) => made.world.store.theOpenTurn(id))).toEqual([null, null, null]),
  )
  try {
    await app.recordOpenForQuit()
    await app.closeAll()
    for (const id of ids)
      expect(made.world.store.events(id).filter(({ event }) => event.type === 'error')).toEqual([])
  } finally {
    made.close()
    await made.world.cleanUp()
  }
})

it.each(['idle', 'working'] as const)(
  'a conversation (%s) closed as its link is lost ends in the window, and shows no failure',
  async (state) => {
    const made = fixture(state === 'working' ? 'drop' : 'normal')
    const app = made.host()
    const sink = new RecordingSink('fictional-window')
    const id = await create(app, sink, made.connection.id)
    if (state === 'working') {
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'A turn.' })
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
    }
    try {
      const closed = executeRuntimeCommand(app, sink, { kind: 'close', sessionId: id })
      made.client.close()
      await closed
      expect(made.world.store.events(id).filter(({ event }) => event.type === 'error')).toEqual([])
      expect(made.world.store.recordedOne(id)?.status).toBe('ended')
      const said = createTranscript()
      for (const { event } of sink.messages) applyEvent(said, event)
      expect(said).toMatchObject({ ended: true, activity: null })
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    }
  },
)
