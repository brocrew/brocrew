import { FakeRuntime } from '@brobot2/runtime/testing'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import type { PluginInstructionSource } from '../src/main/plugins/instructions'
import { createSqliteDraftStorage } from '../src/main/database/sqlite/workspace/drafts'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand, registerRuntimeIpc } from '../src/main/runtime/ipc'
import { readableError } from '../src/renderer/src/lib/session-record'
import { RUNTIME_COMMAND_CHANNEL } from '../src/shared/runtime-ipc'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { deferredRelease } from './helpers/test-timing'
import { RecordingSink } from './lib/host-fixture'
import { A_ROUTE, create, fixture } from './lib/a-server-conversation'

it.each(['drop', 'quit', 'approval'] as const)('recovers after %s', async (how) => {
  const { host, world, start, resume, client, turns, connection, nextLink, close, answerMayLeave } =
    fixture(how)
  let app = host()
  // Only a person may stop a conversation that waits for a person.
  const sink = new RecordingSink(how === 'approval' ? 'webContents:1' : 'fictional-window')
  try {
    const created = await executeRuntimeCommand(app, sink, {
      kind: 'createSession',
      provider: 'codex',
      profileId: 'brobot',
      connectionId: connection.id,
      model: 'fake-codex-a',
      reasoningEffort: 'medium',
    })
    expect(created).toHaveProperty('sessionId')
    const { sessionId } = created as { sessionId: string }
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    const handle = await start.mock.results[0]!.value
    const sent = vi.spyOn(handle, 'send')
    const granted = vi.spyOn(handle, 'respondPermission')
    if (how === 'approval')
      await vi.waitFor(() => expect(sink.find('permission_request')).toBeDefined())
    if (how === 'quit') {
      await app.recordOpenForQuit()
      await app.closeAll()
      expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
      app = host()
    } else {
      client.close()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    }
    const launched = world.store.newestOfType?.(sessionId, 'launched')?.event
    expect(launched).toMatchObject({
      type: 'launched',
      onServer: { connectionId: connection.id, serverSessionKey: expect.any(String) },
    })
    if (launched?.type !== 'launched' || !launched.onServer)
      throw new Error('Missing server launch.')
    const { serverSessionKey } = launched.onServer
    expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
    expect(turns.running()).toBe(1)
    expect(start).toHaveBeenCalledOnce()

    expect(await executeRuntimeCommand(app, sink, { kind: 'look', sessionId })).toMatchObject({
      liveness: { state: 'disconnected' },
    })
    // The lists name its server and say the same, unless it waits for a person.
    const listed = () =>
      [...app.resumableSessions(), ...app.unresumableSessions()].find(
        (one) => one.sessionId === sessionId,
      )
    expect(listed()).toMatchObject({
      server: connection.name,
      state: how === 'approval' ? { is: 'needs-you' } : { is: 'disconnected', working: true },
    })
    if (how === 'drop') {
      expect(
        await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true }),
      ).toMatchObject({
        liveness: { state: 'disconnected', detail: 'The server link was interrupted.' },
      })
    }
    const next = nextLink()
    if (how === 'quit') {
      await handle.interrupt()
      answerMayLeave.release()
      await vi.waitFor(async () =>
        expect(await next.ask('turn.status', { key: serverSessionKey })).toMatchObject({
          status: 'finished',
          answer: { type: 'assistant_message', text: expect.stringContaining('Keep working.') },
          ending: { state: 'interrupted' },
        }),
      )
    }
    const checked = await executeRuntimeCommand(app, sink, {
      kind: 'look',
      sessionId,
      checkStatus: true,
    })
    expect(checked).toMatchObject({ sessionId, connectionId: connection.id })
    if (how === 'quit') expect(checked).toMatchObject({ liveness: { state: 'ended' } })
    if (how === 'drop') {
      expect(checked).toMatchObject({ liveness: { state: 'live' } })
      expect(listed()).toMatchObject({ server: connection.name, state: { is: 'active' } })
      expect(turns.running()).toBe(1)
      const confirm = deferredRelease()
      const interrupt = handle.interrupt.bind(handle)
      vi.spyOn(handle, 'interrupt').mockImplementationOnce(async () => {
        await confirm.promise
        await interrupt()
      })
      try {
        const stopping = executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
        await vi.waitFor(() => expect(sink.liveness.at(-1)?.stopRequested).toBe(true))
        expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
        confirm.release()
        await stopping
      } finally {
        confirm.release()
      }
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.stopRequested).toBeUndefined())
    }
    if (how === 'approval') {
      // Its card is still open; a Stop takes it away.
      expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
      await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    }
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).toBeNull())
    expect(world.store.lastEndedTurn(sessionId)?.how).toBe('it-was-stopped')
    // Met again, it is closed once it is idle: its next message reopens it.
    if (how === 'drop') await vi.waitFor(() => expect(handle.status()).toBe('ended'))
    if (how !== 'drop') {
      const answers = world.store
        .events(sessionId)
        .filter(({ event }) => event.type === 'assistant_message')
      expect(answers).toHaveLength(1)
      expect(answers[0]?.event).toMatchObject({ text: expect.stringContaining('Keep working.') })
    }
    if (how === 'approval') {
      const card = sink.find('permission_request')
      if (!card) throw new Error('Missing provider approval.')
      expect(world.store.events(sessionId).map(({ event }) => event)).toContainEqual({
        type: 'request_interrupted',
        requestId: card.id,
      })
    }
    expect(granted).not.toHaveBeenCalled()
    expect(sent).not.toHaveBeenCalled()
    expect(start).toHaveBeenCalledOnce()
    expect(resume).not.toHaveBeenCalled()
    if (how === 'quit') {
      expect(await executeRuntimeCommand(app, sink, { kind: 'resume', sessionId })).toMatchObject({
        sessionId,
        connectionId: connection.id,
        ref: handle.ref,
      })
      expect(resume).toHaveBeenCalledOnce()
      expect(sent).not.toHaveBeenCalled()
      const reopened = world.store.newestOfType?.(sessionId, 'launched')?.event
      expect(reopened).toMatchObject({
        type: 'launched',
        onServer: { connectionId: connection.id, serverSessionKey: expect.any(String) },
      })
      expect(reopened?.type === 'launched' && reopened.onServer?.serverSessionKey).not.toBe(
        serverSessionKey,
      )
    }
  } finally {
    answerMayLeave.release()
    await app.recordOpenForQuit()
    await app.closeAll()
    await (await start.mock.results[0]?.value)?.close()
    close()
    await world.cleanUp()
  }
})

it('answers Stop and send with its words held if the link drops during Stop', async () => {
  const { host, world, start, client, connection, close } = fixture('drop')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  const stopEntered = deferredRelease()
  const stopMayAnswer = deferredRelease()
  let pressing: Promise<unknown> | undefined
  try {
    const sessionId = await create(app, sink, connection.id)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    const handle = await start.mock.results[0]!.value
    const sent = vi.spyOn(handle, 'send')
    vi.spyOn(handle, 'interrupt').mockImplementation(async () => {
      stopEntered.release()
      await stopMayAnswer.promise
    })

    const text = 'Use the smaller room instead.'
    let answered = false
    pressing = executeRuntimeCommand(app, sink, { kind: 'sendInterrupting', sessionId, text }).then(
      () => {
        answered = true
      },
    )
    void pressing.catch(() => {})
    await stopEntered.promise
    client.close()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    await vi.waitFor(() => expect(answered).toBe(true), { timeout: 1_000 })
    expect(world.store.messagesWaitingIn(sessionId)).toEqual([expect.objectContaining({ text })])
    expect(handle.status()).toBe('working')
    expect(sent).not.toHaveBeenCalled()
  } finally {
    stopMayAnswer.release()
    await app.recordOpenForQuit()
    await app.closeAll()
    await pressing?.catch(() => undefined)
    await (await start.mock.results[0]?.value)?.close()
    close()
    await world.cleanUp()
  }
})

/** A turn held on the server whose first interrupt waits on `reply`, and whose commands end. */
async function aStoppableServerTurn(reply: Promise<void>) {
  const made = fixture('drop')
  const ended = vi.fn()
  const launch = made.start.getMockImplementation()!
  made.start.mockImplementationOnce(async (options) => {
    const handle = await launch(options)
    // Advertised to the app, so it can end the commands the stopped turn started.
    Object.assign(handle, { endEverythingTheTurnStarted: ended })
    const interrupt = handle.interrupt.bind(handle)
    vi.spyOn(handle, 'interrupt').mockImplementationOnce(async () => {
      await reply
      await interrupt()
    })
    return handle
  })
  const app = made.host()
  const sink = new RecordingSink('fictional-window')
  const sessionId = await create(app, sink, made.connection.id)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
  await vi.waitFor(() => expect(made.world.store.theOpenTurn(sessionId)).not.toBeNull())
  const handle = await made.start.mock.results[0]!.value
  const asks = () =>
    made.world.store.events(sessionId).filter(({ event }) => event.type === 'work_interrupted')
  const disconnect = async () => {
    made.client.close()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
  }
  const stopped = async () => {
    await vi.waitFor(() => expect(made.world.store.theOpenTurn(sessionId)).toBeNull())
    expect(made.world.store.lastEndedTurn(sessionId)?.how).toBe('it-was-stopped')
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.stopRequested).toBeUndefined())
    expect(asks()).toHaveLength(1)
  }
  const done = async () => {
    await app.recordOpenForQuit()
    await app.closeAll()
    await handle.close()
    made.close()
    await made.world.cleanUp()
  }
  return { ...made, app, sink, sessionId, handle, ended, asks, disconnect, stopped, done }
}

it.each([
  { presses: [{ kind: 'interrupt' }] },
  { presses: [{ kind: 'pause', act: 'stopTurns' }] },
  { presses: [{ kind: 'pause', act: 'stopTurns' }, { kind: 'interrupt' }] },
])(
  'opened again while its server is away, a person’s stop ends the commands of its turn too: %o',
  async ({ presses }) => {
    const turn = await aStoppableServerTurn(Promise.resolve())
    const { sessionId, ended, handle } = turn
    const window = new RecordingSink('webContents:1')
    let app = turn.app
    const quit = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    }
    try {
      await turn.disconnect()
      await quit()
      app = turn.host()
      // Its own first question, asked as it opens, has had no answer.
      await executeRuntimeCommand(app, window, { kind: 'look', sessionId, checkStatus: true })
      for (const press of presses) await executeRuntimeCommand(app, window, { ...press, sessionId })
      expect(turn.asks()).toHaveLength(presses.length)
      expect(
        turn.world.store
          .events(sessionId)
          .slice(-2)
          .map(({ event }) => event),
      ).toMatchObject([
        { type: 'user_command', command: 'interrupted' },
        { type: 'work_interrupted', by: 'a-person' },
      ])
      expect(ended).not.toHaveBeenCalled()
      turn.nextLink()
      await app.checkServerStatus(sessionId, window)
      await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
    } finally {
      await quit()
      await handle.close()
      turn.close()
      await turn.world.cleanUp()
    }
  },
)

it('a Stop while disconnected says Stop requested and goes once Check again reattaches', async () => {
  const answer = deferredRelease()
  const turn = await aStoppableServerTurn(answer.promise)
  const { app, sink, sessionId, handle, ended, asks, turns } = turn
  try {
    await turn.disconnect()
    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    expect(sink.liveness.at(-1)).toMatchObject({ state: 'disconnected', stopRequested: true })
    expect(asks()).toHaveLength(1)
    expect(handle.interrupt).not.toHaveBeenCalled()
    expect(turns.running()).toBe(1)

    turn.nextLink()
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true })
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(ended).toHaveBeenCalled())

    // The stop is still unanswered: a further press joins it, and it is said once its bound passes.
    const joined = executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    await vi.waitFor(() => expect(sink.find('stop_unanswered')).toBeDefined(), { timeout: 5_000 })
    expect(handle.interrupt).toHaveBeenCalledOnce()
    expect(asks()).toHaveLength(1)

    answer.release()
    await joined
    await turn.stopped()
  } finally {
    answer.release()
    await turn.done()
  }
})

it('a Stop of that conversation is recorded once beside Stop now while disconnected', async () => {
  const turn = await aStoppableServerTurn(Promise.resolve())
  const { app, sessionId, asks } = turn
  const window = new RecordingSink('webContents:1')
  try {
    await turn.disconnect()
    await executeRuntimeCommand(app, window, { kind: 'pause', act: 'stopTurns' })
    await executeRuntimeCommand(app, window, { kind: 'interrupt', sessionId })
    await executeRuntimeCommand(app, window, { kind: 'interrupt', sessionId })
    expect(asks()).toHaveLength(2)
    expect(asks()[0]?.event).toMatchObject({ by: 'a-person', everyAgent: true })
    expect(asks()[1]?.event).not.toHaveProperty('everyAgent')
  } finally {
    await turn.done()
  }
})

it('keeps a named agent Stop reason while a server turn is disconnected', async () => {
  const answer = deferredRelease()
  const turn = await aStoppableServerTurn(answer.promise)
  const { app, sink, sessionId, handle, asks } = turn
  const agent = 'fictional-supervisor'
  try {
    await turn.disconnect()
    await app.interrupt(sessionId, { ownerId: agentCallerId(agent) })
    expect(asks()).toHaveLength(1)
    expect(asks()[0]?.event).toMatchObject({ by: 'an-agent', agent, reason: 'no reason given' })
    expect(handle.interrupt).not.toHaveBeenCalled()

    turn.nextLink()
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true })
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledOnce())
    answer.release()
    await turn.stopped()
  } finally {
    answer.release()
    await turn.done()
  }
})

it('a Stop the dropped link never answered goes again once Check again reattaches', async () => {
  const turn = await aStoppableServerTurn(new Promise<void>(() => {}))
  const { app, sink, sessionId, handle, ended } = turn
  try {
    // The press fails as its link drops; the ask it recorded stays owed.
    const first = executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId }).catch(() => {})
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.stopRequested).toBe(true))
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledOnce())
    await turn.disconnect()
    await first
    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    const endedBefore = ended.mock.calls.length

    turn.nextLink()
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true })
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(ended.mock.calls.length).toBeGreaterThan(endedBefore))
    await turn.stopped()
  } finally {
    await turn.done()
  }
})

it('a Stop pressed while disconnected is sent after a quit, a reopen and Check again', async () => {
  const turn = await aStoppableServerTurn(Promise.resolve())
  const { sink, sessionId, handle, ended } = turn
  let reopened: RuntimeHost | undefined
  try {
    await turn.disconnect()
    await executeRuntimeCommand(turn.app, sink, { kind: 'interrupt', sessionId })
    await turn.app.recordOpenForQuit()
    await turn.app.closeAll()
    reopened = turn.host()
    expect(
      await executeRuntimeCommand(reopened, sink, { kind: 'look', sessionId, checkStatus: true }),
    ).toMatchObject({
      liveness: { state: 'disconnected', stopRequested: true },
    })
    expect(handle.interrupt).not.toHaveBeenCalled()

    turn.nextLink()
    await executeRuntimeCommand(reopened, sink, { kind: 'look', sessionId, checkStatus: true })
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledOnce())
    expect(ended).toHaveBeenCalled()
    await vi.waitFor(() => expect(turn.world.store.theOpenTurn(sessionId)).toBeNull())
    expect(turn.world.store.lastEndedTurn(sessionId)?.how).toBe('it-was-stopped')
    expect(turn.asks()).toHaveLength(1)
  } finally {
    await reopened?.recordOpenForQuit()
    await reopened?.closeAll()
    await turn.done()
  }
})

it("a lost Stop and send goes again on Check again without ending the turn's other commands", async () => {
  const turn = await aStoppableServerTurn(new Promise<void>(() => {}))
  const { app, sink, sessionId, handle, ended, world } = turn
  const stoppedTurn = world.store.theOpenTurn(sessionId)!.id
  try {
    void executeRuntimeCommand(app, sink, {
      kind: 'sendInterrupting',
      sessionId,
      text: 'Instead.',
    }).catch(() => {})
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledOnce())
    await turn.disconnect()

    turn.nextLink()
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true })
    await vi.waitFor(() => expect(handle.interrupt).toHaveBeenCalledTimes(2))
    // The stopped turn closes, and its held words may already have started the next one.
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)?.id).not.toBe(stoppedTurn))
    expect(ended).not.toHaveBeenCalled()
    expect(turn.asks()).toHaveLength(1)
  } finally {
    await turn.done()
  }
})

it('Check again replays no older stop for a turn whose only stop is a cancelled card', async () => {
  const { host, world, start, client, connection, nextLink, close } = fixture('drop')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  const plant = (id: string, event: TranscriptEvent) =>
    world.store.append(id, world.store.nextOrdinal(id), event, Date.now())
  try {
    const sessionId = await create(app, sink, connection.id)
    plant(sessionId, { type: 'work_interrupted', by: 'an-agent', agent: 'fictional-older-asker' })
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    plant(sessionId, { type: 'user_decision', requestId: 'card', outcome: 'cancel' })
    const handle = await start.mock.results[0]!.value
    const interrupted = vi.spyOn(handle, 'interrupt')
    client.close()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))

    nextLink()
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(interrupted).not.toHaveBeenCalled()
    expect(sink.find('stop_unanswered')).toBeUndefined()
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    await (await start.mock.results[0]?.value)?.close()
    close()
    await world.cleanUp()
  }
})

it('checks an idle released server conversation and sends the next draft only on request', async () => {
  const { host, world, start, resume, client, turns, connection, nextLink, close } =
    fixture('normal')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const sessionId = await create(app, sink, connection.id)
    const handle = await start.mock.results[0]!.value
    const sent = vi.spyOn(handle, 'send')
    const draft = { slot: `session:${sessionId}`, text: 'Next input.', attached: [] }
    const drafts = createSqliteDraftStorage(world.db)
    await drafts.persist({ drafts: [draft] })
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'First input.' })
    await vi.waitFor(() => {
      expect(world.store.lastEndedTurn(sessionId)).not.toBeNull()
      expect(world.store.theOpenTurn(sessionId)).toBeNull()
      expect(world.store.newestOfType?.(sessionId, 'status')?.event).toMatchObject({
        state: 'idle',
      })
    })
    const launched = world.store.newestOfType?.(sessionId, 'launched')?.event
    if (launched?.type !== 'launched' || !launched.onServer)
      throw new Error('Missing server launch.')
    const key = launched.onServer.serverSessionKey

    client.close()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    const next = nextLink()
    await vi.waitFor(async () =>
      expect(await next.ask('turn.status', { key })).toMatchObject({
        status: 'finished',
        ref: handle.ref,
        answer: { type: 'assistant_message' },
        ending: { state: 'completed' },
      }),
    )
    expect(turns.running()).toBe(0)
    const checked = await executeRuntimeCommand(app, sink, {
      kind: 'look',
      sessionId,
      checkStatus: true,
    })

    expect(start).toHaveBeenCalledOnce()
    expect(resume).not.toHaveBeenCalled()
    expect(sent).toHaveBeenCalledOnce()
    expect(drafts.read()).toMatchObject({ drafts: [draft] })
    const conversation = () => world.store.events(sessionId).map(({ event }) => event)
    expect(conversation().filter((event) => event.type === 'assistant_message')).toHaveLength(1)
    expect(sink.liveness.at(-1)?.state).toBe('ended')
    expect(sink.events()).toContainEqual({ type: 'status', state: 'ended' })
    expect(checked).toMatchObject({
      sessionId,
      connectionId: connection.id,
      liveness: { state: 'ended' },
      cannotTakeAMessage: null,
    })
    expect(await executeRuntimeCommand(app, sink, { kind: 'look', sessionId })).toMatchObject({
      liveness: { state: 'ended' },
    })

    const sentDraft = await executeRuntimeCommand(app, sink, {
      kind: 'startAndSend',
      sessionId,
      text: draft.text,
    })
    expect(sentDraft).not.toHaveProperty('notSent')
    expect(start).toHaveBeenCalledOnce()
    expect(resume).toHaveBeenCalledExactlyOnceWith(handle.ref, expect.any(Object))
    await vi.waitFor(() =>
      expect(conversation().filter((event) => event.type === 'assistant_message')).toHaveLength(2),
    )
    expect(
      conversation()
        .filter((event) => event.type === 'user_turn')
        .map(({ text }) => text),
    ).toEqual(['First input.', draft.text])
    expect(world.store.newestOfType?.(sessionId, 'launched')?.event).toMatchObject({
      onServer: { connectionId: connection.id, serverSessionKey: expect.any(String) },
    })
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

it('does not attach the previous answer to a send lost before server acceptance', async () => {
  const { host, world, start, client, connection, nextLink, dropNextInput, close } =
    fixture('normal')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const sessionId = await create(app, sink, connection.id)
    const handle = await start.mock.results[0]!.value
    const sent = vi.spyOn(handle, 'send')
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'First input.' })
    await vi.waitFor(() => {
      expect(world.store.theOpenTurn(sessionId)).toBeNull()
      expect(world.store.lastEndedTurn(sessionId)).not.toBeNull()
      expect(world.store.newestOfType?.(sessionId, 'status')?.event).toMatchObject({
        state: 'idle',
      })
    })
    const launched = world.store.newestOfType?.(sessionId, 'launched')?.event
    if (launched?.type !== 'launched' || !launched.onServer)
      throw new Error('Missing server launch.')

    const dropped = deferredRelease()
    dropNextInput(dropped.release)
    const rejected = expect(
      executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Never delivered.' }),
    ).rejects.toThrow('The server link was interrupted.')
    await dropped.promise
    client.close()
    await rejected
    expect(world.store.theOpenTurn(sessionId)).toBeNull()
    expect(sent).toHaveBeenCalledOnce()

    const next = nextLink()
    expect(
      await next.ask('turn.status', { key: launched.onServer.serverSessionKey }),
    ).toMatchObject({
      status: 'finished',
      answer: { type: 'assistant_message', text: expect.stringContaining('First input.') },
      ending: { state: 'completed' },
    })
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true })
    const events = world.store.events(sessionId).map(({ event }) => event)
    expect(events.filter((event) => event.type === 'user_turn').map(({ text }) => text)).toEqual([
      'First input.',
    ])
    expect(events.filter((event) => event.type === 'assistant_message')).toHaveLength(1)
    expect(sent).toHaveBeenCalledOnce()
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

it('cancels a reconnect without dropping another conversation on the shared link', async () => {
  const { host, world, start, client, connection, turns, nextLink, holdReconnectReply, close } =
    fixture('drop')
  const app = host()
  const firstSink = new RecordingSink('first-window')
  const secondSink = new RecordingSink('second-window')
  const replyMayLeave = deferredRelease()
  try {
    const first = await create(app, firstSink, connection.id)
    const second = await create(app, secondSink, connection.id)
    await executeRuntimeCommand(app, firstSink, { kind: 'send', sessionId: first, text: 'First.' })
    await executeRuntimeCommand(app, secondSink, {
      kind: 'send',
      sessionId: second,
      text: 'Second.',
    })
    client.close()
    await vi.waitFor(() => expect(firstSink.liveness.at(-1)?.state).toBe('disconnected'))
    await vi.waitFor(() => expect(secondSink.liveness.at(-1)?.state).toBe('disconnected'))

    nextLink()
    expect(
      await executeRuntimeCommand(app, secondSink, {
        kind: 'look',
        sessionId: second,
        checkStatus: true,
      }),
    ).toMatchObject({ liveness: { state: 'live' } })
    const readyToReply = deferredRelease()
    holdReconnectReply(() => {
      readyToReply.release()
      return replyMayLeave.promise
    })
    const checking = executeRuntimeCommand(app, firstSink, {
      kind: 'look',
      sessionId: first,
      checkStatus: true,
    })
    await readyToReply.promise
    await executeRuntimeCommand(app, firstSink, { kind: 'close', sessionId: first })
    replyMayLeave.release()
    await checking

    expect(turns.running()).toBe(2)
    expect(
      await executeRuntimeCommand(app, secondSink, { kind: 'look', sessionId: second }),
    ).toMatchObject({ liveness: { state: 'live' } })
    await executeRuntimeCommand(app, secondSink, { kind: 'interrupt', sessionId: second })
    await vi.waitFor(() => expect(world.store.lastEndedTurn(second)?.how).toBe('it-was-stopped'))
    expect(turns.running()).toBe(1)
  } finally {
    replyMayLeave.release()
    await app.recordOpenForQuit()
    await app.closeAll()
    for (const result of start.mock.results) await (await result.value)?.close()
    close()
    await world.cleanUp()
  }
})

/** A window on this host, and what it keeps of a command the host rejects. */
function aWindowOn(app: RuntimeHost) {
  const sink = new RecordingSink('fictional-window')
  let door!: (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>
  registerRuntimeIpc({
    ipc: { handle: (_channel, listener) => (door = async (event, raw) => listener(event, raw)) },
    host: app,
    sinkFor: () => sink,
  })
  const refusalOf = async (command: object) => {
    const refused: unknown = await door({} as IpcMainInvokeEvent, command).catch(
      (error: unknown) => error,
    )
    // What Electron's two halves make of a rejection, then what the window keeps of it.
    const crossed = `Error invoking remote method '${RUNTIME_COMMAND_CHANNEL}': ${String(refused)}`
    return { refused, kept: readableError(new Error(crossed)) }
  }
  return { sink, refusalOf }
}

it('says the composer sentence, not the broken pipe, for a send as the link drops', async () => {
  const { host, world, start, connection, failNextWrite, close } = fixture('normal')
  const app = host()
  const { sink, refusalOf } = aWindowOn(app)
  try {
    const sessionId = await create(app, sink, connection.id)
    const handle = await start.mock.results[0]!.value
    const sent = vi.spyOn(handle, 'send')
    const draft = { slot: `session:${sessionId}`, text: 'Never delivered.', attached: [] }
    const drafts = createSqliteDraftStorage(world.db)
    await drafts.persist({ drafts: [draft] })

    failNextWrite()
    const { refused, kept } = await refusalOf({ kind: 'send', sessionId, text: draft.text })

    expect(kept).toBe('Check again before sending.')
    expect((refused as Error).cause).toMatchObject({ message: 'write EPIPE' })
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    expect(sent).not.toHaveBeenCalled()
    expect(drafts.read()).toMatchObject({ drafts: [draft] })
    expect(world.store.events(sessionId).map(({ event }) => event.type)).not.toContain('user_turn')
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

it.each([
  ['a Stop', { kind: 'interrupt' }],
  ['a model change', { kind: 'setSessionSetting', body: { kind: 'model', value: 'other' } }],
  [
    'a card answer',
    { kind: 'respondPermission', requestId: 'card', decision: { outcome: 'allow' } },
  ],
  ['a go-ahead', { kind: 'endPlanMode', text: 'Start work.' }],
] as const)('keeps what the stream threw for %s as the link drops', async (name, command) => {
  const { host, world, start, connection, failNextWrite, close } = fixture(
    name === 'a card answer' ? 'approval' : name === 'a Stop' ? 'drop' : 'normal',
  )
  const app = host()
  const { sink, refusalOf } = aWindowOn(app)
  try {
    const sessionId = await create(app, sink, connection.id, { planMode: name === 'a go-ahead' })
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    let requestId = ''
    if (name === 'a Stop' || name === 'a card answer') {
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
      await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    }
    if (name === 'a card answer')
      await vi.waitFor(() => {
        const card = sink.find('permission_request')
        expect(card).toBeDefined()
        requestId = card!.id
      })

    failNextWrite()
    const { kept } = await refusalOf({
      ...command,
      ...(requestId ? { requestId } : {}),
      sessionId,
    })

    expect(kept).toBe('write EPIPE')
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

it("keeps the host's own words for a go-ahead whose own send is what's lost", async () => {
  const { host, world, start, connection, failNextWrite, close } = fixture('normal')
  const app = host()
  const { sink, refusalOf } = aWindowOn(app)
  try {
    const sessionId = await create(app, sink, connection.id, { planMode: true })
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    const handle = await start.mock.results[0]!.value
    const planMode = vi.spyOn(handle, 'setPlanMode')

    failNextWrite('send')
    const { kept } = await refusalOf({ kind: 'endPlanMode', sessionId, text: 'Start work.' })

    expect(planMode).toHaveBeenCalledWith(false)
    // The host words this one itself, so it never reaches the door as a dropped link.
    expect(kept).toBe(
      'the plan was released but the go-ahead was not sent (write EPIPE) — type your next message to carry on',
    )
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

/** Whichever program runs the conversation on the server: its plugins reach it the same way. */
const PROGRAMS = ['codex', 'claude'] as const

it.each(PROGRAMS)(
  "gives a %s conversation on a server the profile's plugins, reached through its host's proxy",
  async (provider) => {
    const { host, start, connection, close } = fixture('normal', [A_ROUTE], undefined, provider)
    const app = host()
    try {
      await create(app, new RecordingSink('fictional-window'), connection.id, undefined, provider)
      expect(start.mock.calls[0]![0].managedPluginMcp).toEqual([
        {
          ...A_ROUTE,
          via: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/.+\/plugin-chrome$/),
        },
      ])
    } finally {
      await app.closeAll()
      close()
    }
  },
)

it.each(PROGRAMS)(
  'tells a %s conversation on a server where its plugins run when their catalogue is first read after its launch',
  async (provider) => {
    let catalogue: ReturnType<PluginInstructionSource['instructionCatalogue']> = null
    const { host, world, start, connection, close } = fixture(
      'normal',
      [A_ROUTE],
      { instructionCatalogue: () => catalogue },
      provider,
    )
    const app = host()
    const sink = new RecordingSink('fictional-window')
    try {
      const sessionId = await create(app, sink, connection.id, undefined, provider)
      const handle = await start.mock.results[0]!.value
      const sent = vi.spyOn(handle, 'send')
      const turn = async (text: string) => {
        await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text })
        await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).toBeNull())
        await vi.waitFor(() => expect(handle.status()).toBe('idle'))
        return String(sent.mock.calls.at(-1)?.[0])
      }
      expect(await turn('Keep working.')).not.toContain('not on this one')
      catalogue = [
        { id: 'chrome', name: 'Chrome', state: 'Running', tools: 'all agents', service: 'chrome' },
      ]
      const told = await turn('Go on.')
      expect(told).toContain('Plugin information')
      expect(told).toContain(
        'Plugins run on the person’s computer, not on this one. When a plugin tool takes a file, ' +
          'give its path on this computer, whatever folder the tool names, and BroCrew copies it ' +
          'over for the call.',
      )
      // Told once: a turn with the same catalogue does not repeat it.
      expect(await turn('And on.')).not.toContain('not on this one')
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      close()
      await world.cleanUp()
    }
  },
)

it('finds a server conversation by its recorded key after it was opened again for a changed plugin', async () => {
  const routes = [A_ROUTE]
  const { host, fake, world, start, resume, client, turns, connection, nextLink, close } = fixture(
    'normal',
    routes,
  )
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const sessionId = await create(app, sink, connection.id)
    const first = await start.mock.results[0]!.value
    const recorded = world.store.newestOfType?.(sessionId, 'launched')?.event
    expect(recorded).toMatchObject({ onServer: { serverSessionKey: expect.any(String) } })
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).toBeNull())
    await vi.waitFor(() => expect(first.status()).toBe('idle'))
    // A plugin's route changes between turns, so its provider is closed and opened again with it.
    routes[0] = { ...A_ROUTE, url: 'http://127.0.0.1:4101/mcp' }
    resume.mockImplementationOnce(async (ref, options) => {
      const again = await FakeRuntime.prototype.resume.call(fake, ref, options)
      again.holdNextTurn()
      return again
    })
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Go on.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    expect(resume).toHaveBeenCalledOnce()
    expect(first.status()).toBe('ended')
    expect(turns.running()).toBe(1)
    // The app was told of no new launch: its record still names the first key.
    expect(world.store.newestOfType?.(sessionId, 'launched')?.event).toEqual(recorded)
    client.close()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    nextLink()
    // By that key the turn is found still running, not read as a conversation that is gone.
    expect(
      await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true }),
    ).toMatchObject({ liveness: { state: 'live' } })
    expect(turns.running()).toBe(1)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})
