import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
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
    const send = vi.spyOn(FakeSessionHandle.prototype, 'send')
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
      send.mockClear()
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
      send.mockRestore()
      await close()
      made.close()
      await made.world.cleanUp()
    }
  },
)

// Opened again while its server is away: the record alone holds the words and the open turn.
describe.each(['codex', 'claude'] as const)(
  'opened again while its server is away: %s',
  (provider) => {
    let made: ReturnType<typeof fixture>
    let app: RuntimeHost
    let sessionId: string
    let send: MockInstance<FakeSessionHandle['send']>
    const sink = new RecordingSink('webContents:1')
    const command = (one: object) => executeRuntimeCommand(app, sink, one)
    const close = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    }
    const waiting = () => made.world.store.messagesWaitingIn(sessionId)
    const serverIsBack = async () => {
      made.nextLink()
      await app.checkServerStatus(sessionId, sink)
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    beforeEach(async () => {
      made = fixture('drop', [], undefined, provider)
      app = made.host()
      sessionId = await create(app, sink, made.connection.id, undefined, provider)
      await command({ kind: 'send', sessionId, text: 'Look out of the window.' })
      await command({ kind: 'queueMessage', sessionId, text: WORDS })
      expect(waiting()).toHaveLength(1)
      made.loseTheLinkUnnoticed()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      await close()
      app = made.host()
      send = vi.spyOn(FakeSessionHandle.prototype, 'send')
    })

    afterEach(async () => {
      send.mockRestore()
      await close()
      made.close()
      await made.world.cleanUp()
    })

    const takeItBack = () =>
      command({ kind: 'cancelQueuedMessage', sessionId, messageId: waiting()[0]!.messageId })

    it('a waiting message is taken back', async () => {
      await takeItBack()
      expect(waiting()).toEqual([])
      await serverIsBack()
      expect(send).not.toHaveBeenCalled()
    })

    it('also while the server is being asked', async () => {
      const answer = deferredRelease()
      made.holdStatusReply(() => answer.promise)
      made.nextLink()
      const checked = app.checkServerStatus(sessionId, sink)
      await takeItBack()
      answer.release()
      await checked
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(waiting()).toEqual([])
      expect(send).not.toHaveBeenCalled()
    })

    it('Stop takes back what waits, and the turn is stopped once the server is back', async () => {
      const interrupt = vi.spyOn(FakeSessionHandle.prototype, 'interrupt')
      await command({ kind: 'interrupt', sessionId })
      expect(waiting()).toEqual([])
      expect(interrupt).not.toHaveBeenCalled()
      await serverIsBack()
      expect(interrupt).toHaveBeenCalledOnce()
      expect(send).not.toHaveBeenCalled()
      interrupt.mockRestore()
    })

    it.each([false, true])(
      'Stop now under it takes it back and stops the turn once the server is back, the server being asked: %s',
      async (beingAsked) => {
        const interrupt = vi.spyOn(FakeSessionHandle.prototype, 'interrupt')
        const answer = deferredRelease()
        try {
          if (beingAsked) {
            made.holdStatusReply(() => answer.promise)
            made.nextLink()
          }
          const checked = beingAsked ? app.checkServerStatus(sessionId, sink) : undefined
          const messageId = waiting()[0]!.messageId
          await command({ kind: 'takeBackAndStop', sessionId, messageId })
          expect(waiting()).toEqual([])
          expect(made.world.store.lastAskToStop(sessionId)).toMatchObject({ by: 'a-person' })
          expect(interrupt).not.toHaveBeenCalled()
          answer.release()
          await (checked ?? serverIsBack())
          await vi.waitFor(() => expect(interrupt).toHaveBeenCalledOnce())
          expect(send).not.toHaveBeenCalled()
        } finally {
          answer.release()
          interrupt.mockRestore()
        }
      },
    )

    it.each(['stopTurns', 'endProcesses'] as const)(
      '%s stops the turn once the server is back, and what waits goes in after Resume',
      async (act) => {
        const interrupt = vi.spyOn(FakeSessionHandle.prototype, 'interrupt')
        try {
          await command({ kind: 'pause', act })
          await command({ kind: 'pause', act })
          expect(waiting()).toHaveLength(1)
          expect(made.world.store.lastAskToStop(sessionId)).toMatchObject({ by: 'a-person' })
          expect(interrupt).not.toHaveBeenCalled()
          await serverIsBack()
          expect(interrupt).toHaveBeenCalledOnce()
          expect(send).not.toHaveBeenCalled()
          await command({ kind: 'pause', act: 'resume' })
          await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
          expect(send.mock.calls[0]![0]).toContain(WORDS)
        } finally {
          interrupt.mockRestore()
        }
      },
    )

    it('Emergency stop, and Resume before the server is back: what waits goes in once, to its next program', async () => {
      const old = (await made.start.mock.results[0]!.value) as FakeSessionHandle
      await command({ kind: 'pause', act: 'endProcesses' })
      await command({ kind: 'pause', act: 'resume' })
      expect(send).not.toHaveBeenCalled()
      await serverIsBack()
      await vi.waitFor(() => expect(send).toHaveBeenCalled())
      expect(old.status()).toBe('ended')
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(send).toHaveBeenCalledOnce()
      expect(send.mock.contexts[0]).not.toBe(old)
      expect(send.mock.calls[0]![0]).toContain(WORDS)
      expect(waiting()).toEqual([])
    })

    it.each(['stopTurns', 'endProcesses'] as const)(
      '%s pressed while the server is being asked stops the turn too',
      async (act) => {
        const interrupt = vi.spyOn(FakeSessionHandle.prototype, 'interrupt')
        try {
          const answer = deferredRelease()
          made.holdStatusReply(() => answer.promise)
          made.nextLink()
          const checked = app.checkServerStatus(sessionId, sink)
          const pressed = command({ kind: 'pause', act })
          answer.release()
          await Promise.all([checked, pressed])
          await app.checkServerStatus(sessionId, sink)
          await vi.waitFor(() => expect(interrupt).toHaveBeenCalledOnce())
        } finally {
          interrupt.mockRestore()
        }
      },
    )

    it('Pause alone leaves the turn running', async () => {
      const interrupt = vi.spyOn(FakeSessionHandle.prototype, 'interrupt')
      try {
        await command({ kind: 'pause', act: 'pause' })
        await serverIsBack()
        expect(interrupt).not.toHaveBeenCalled()
      } finally {
        interrupt.mockRestore()
      }
    })

    it('while everything is paused nothing goes in, and after Resume it does', async () => {
      await command({ kind: 'pause', act: 'pause' })
      await serverIsBack()
      const handle = (await made.start.mock.results[0]!.value) as FakeSessionHandle
      await handle.interrupt()
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(send).not.toHaveBeenCalled()
      await command({ kind: 'pause', act: 'resume' })
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      expect(send.mock.calls[0]![0]).toContain(WORDS)
    })
  },
)

// A window that shows the work somebody gave hears that it was taken back, as from a conversation
// that runs.
it('given work that is taken back before its server is back says that the work moved', async () => {
  const made = fixture('drop')
  const sink = new RecordingSink('webContents:1')
  const announce = vi.fn()
  let app = made.host()
  const command = (one: object) => executeRuntimeCommand(app, sink, one)
  const close = async () => {
    await app.recordOpenForQuit()
    await app.closeAll()
  }
  try {
    const holder = await create(app, sink, made.connection.id)
    await command({ kind: 'send', sessionId: holder, text: 'Look out of the window.' })
    const giver = await create(app, sink, made.connection.id)
    const given = await app.giveWork(
      {
        profile: 'brobot',
        to: holder,
        title: 'Fictional count',
        brief: 'Count the fictional spoons.',
        definition_of_done: 'They are counted.',
      },
      { ownerId: agentCallerId(giver) },
    )
    expect(given).toMatchObject({ ok: true })
    const [waiting] = made.world.store.messagesWaitingIn(holder)
    made.loseTheLinkUnnoticed()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    await close()

    app = made.host(false, {}, { announce })
    await app.checkServerStatus(holder, sink).catch(() => {})
    announce.mockClear()
    await command({
      kind: 'cancelQueuedMessage',
      sessionId: holder,
      messageId: waiting!.messageId,
    })
    expect(made.world.store.messagesWaitingIn(holder)).toEqual([])
    expect(announce).toHaveBeenCalledWith({ what: 'work' })
  } finally {
    await close()
    made.close()
    await made.world.cleanUp()
  }
})
