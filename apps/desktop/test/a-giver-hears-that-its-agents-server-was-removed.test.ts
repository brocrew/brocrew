import { FakeRuntime } from '@brobot2/runtime/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { fixtureProviderConfig, RecordingSink } from './lib/host-fixture'

const CUT_OFF =
  'is cut off: the server it was on was removed; nothing more comes from it unless that server is added again.'

afterEach(() => {
  vi.restoreAllMocks()
})

const callOn = async (host: RuntimeHost, who: string, name: ToolName, args: object) =>
  agentToolsFor(host, who)
    .tools.find((one) => one.name === name)!
    .call(args as Record<string, unknown>)

/** A giver on this computer whose agent works on a server, and the link to it lost. */
async function workOnAServer(provider: 'codex' | 'claude', reached = false) {
  const f = fixture('drop', [], undefined, provider)
  const sink = new RecordingSink('webContents:1')
  // The giver runs on this computer: it is opened again there with its own settings and history.
  const host = () => {
    const opened = f.host()
    Object.assign(opened['deps'], { readProviderConfig: fixtureProviderConfig })
    return opened
  }
  vi.spyOn(FakeRuntime.prototype, 'resume').mockImplementation(function (
    this: FakeRuntime,
    _ref,
    options,
  ) {
    return this.start(options as Parameters<FakeRuntime['start']>[0])
  })
  let app = host()
  const { store, db } = f.world
  const worker = await create(app, sink, f.connection.id, undefined, provider)
  const handle = await f.start.mock.results[0]!.value
  const giver = await create(app, sink, `${provider}:sign-in`, undefined, provider)
  await callOn(app, giver, 'give_work', {
    profile: 'brobot',
    to: worker,
    title: 'Plants',
    brief: 'Water the fictional plants.',
    definition_of_done: 'They are wet.',
  })
  await vi.waitFor(() => expect(store.theOpenTurn(worker)).not.toBeNull())
  const loseTheLink = async () => {
    f.client.close()
    await vi.waitFor(async () =>
      expect((await app.look(worker, sink, false)).liveness.state).toBe('disconnected'),
    )
  }
  if (!reached) await loseTheLink()
  const { serverFor } = f.door
  const enabled = (on: 0 | 1) =>
    db.prepare('UPDATE provider_connection SET enabled = ? WHERE id = ?').run(on, f.connection.id)
  const settled = () => new Promise((done) => setTimeout(done, 300))
  return {
    f,
    store,
    worker,
    giver,
    get app() {
      return app
    },
    check: async () => {
      await app.recheckDisconnectedServers()
      await settled()
    },
    remove: () => {
      enabled(0)
      Object.assign(f.door, {
        serverFor: () => undefined,
        removed: (_of: string, id: string) => (id === f.connection.id ? f.connection : undefined),
      })
    },
    addAgain: () => {
      enabled(1)
      Object.assign(f.door, { serverFor, removed: () => undefined })
      f.nextLink()
    },
    restart: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      app = host()
      await settled()
    },
    closeTheGiver: () => app.close(giver, sink),
    openTheGiver: () => app.resumeSession(giver, sink),
    /** What the giver was told of its work, sent or held. */
    told: () =>
      store
        .events(giver)
        .flatMap(({ event }) =>
          event.type === 'user_turn' && /Plants with .* is cut off/.test(event.text)
            ? [event.text]
            : [],
        ),
    /** How often it was told that somebody stopped the work. */
    toldStopped: () =>
      store
        .events(giver)
        .filter(
          ({ event }) =>
            event.type === 'user_turn' && /Plants with .* is not being worked on/.test(event.text),
        ).length,
    loseTheLink,
    stop: async () => {
      await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId: worker })
      await settled()
    },
    goOn: async () => {
      handle.holdNextTurn()
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: worker, text: 'Go on.' })
      await settled()
    },
    /** Its turn ends with the work open, and the conversation is closed, as after a while idle. */
    closeTheWorker: async () => {
      handle['machine'].completeTurn('completed')
      await settled()
      await app.close(worker, sink)
    },
    /** As a person removes it in Settings. */
    removeInSettings: async () => {
      Object.assign(f.door.connections, { remove: async () => void enabled(0) })
      Object.assign(f.door, {
        serverFor: () => undefined,
        removed: (_of: string, id: string) => (id === f.connection.id ? f.connection : undefined),
      })
      await app.removeProviderConnection({ provider, connectionId: f.connection.id })
      await settled()
    },
    piece: () => store.piecesOwnedBy(worker)[0],
    listed: async () => (await callOn(app, giver, 'list_tasks', {})).text,
    finishThere: () => {
      handle['push']({ type: 'assistant_message', text: 'They are wet.', messageId: 'the-answer' })
      handle['machine'].completeTurn('completed')
    },
    answers: () =>
      store
        .events(worker)
        .filter(
          ({ event }) => event.type === 'assistant_message' && event.messageId === 'the-answer',
        ),
    done: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      await handle.close()
      f.close()
      await f.world.cleanUp()
    },
  }
}

describe.each(['codex', 'claude'] as const)('work given on a server: %s', (provider) => {
  const on = async (
    then: (w: Awaited<ReturnType<typeof workOnAServer>>) => Promise<void>,
    reached = false,
  ) => {
    const w = await workOnAServer(provider, reached)
    try {
      await then(w)
    } finally {
      await w.done()
    }
  }

  it('tells its giver once that the server was removed, and leaves the work open', () =>
    on(async (w) => {
      w.remove()
      await w.check()
      await vi.waitFor(() => expect(w.told()).toHaveLength(1))
      expect(w.told()[0]).toContain(CUT_OFF)
      await w.check()
      expect(w.told()).toHaveLength(1)
      expect(w.piece()).toMatchObject({ state: 'working', endedAt: null })
      expect(await w.listed()).toContain('the server it was on was removed')
    }))

  it('says nothing while the server is only out of reach', () =>
    on(async (w) => {
      await w.check()
      expect(w.told()).toEqual([])
      expect(await w.listed()).not.toContain('was removed')
    }))

  it('starts a giver that was closed meanwhile, to tell it', () =>
    on(async (w) => {
      await w.closeTheGiver()
      await w.removeInSettings()
      await w.check()
      await vi.waitFor(() => expect(w.told()).toHaveLength(1))
      await w.check()
      expect(w.told()).toHaveLength(1)
    }))

  it('starts nobody for a server removed earlier: the giver hears it once it runs again', () =>
    on(async (w) => {
      await w.closeTheGiver()
      w.remove()
      await w.restart()
      await w.check()
      await w.check()
      expect(w.app['slots'].has(w.giver)).toBe(false)
      expect(w.told()).toEqual([])
      await w.openTheGiver()
      await vi.waitFor(() => expect(w.told()).toHaveLength(1))
    }))

  it('still tells it once when a person stops the work after the server was added again', () =>
    on(async (w) => {
      w.remove()
      await w.check()
      await vi.waitFor(() => expect(w.told()).toHaveLength(1))
      w.addAgain()
      await w.check()
      expect(w.toldStopped()).toBe(0)
      await w.stop()
      await vi.waitFor(() => expect(w.toldStopped()).toBe(1))
      expect(w.told()).toHaveLength(1)
    }))

  it('tells it that the server was removed although it had heard of an earlier stop', () =>
    on(async (w) => {
      await w.stop()
      await vi.waitFor(() => expect(w.toldStopped()).toBe(1))
      await w.goOn()
      await w.loseTheLink()
      w.remove()
      await w.check()
      await vi.waitFor(() => expect(w.told()).toHaveLength(1))
      expect(w.toldStopped()).toBe(1)
    }, true))

  it('tells it at once when the conversation there had closed with the work open', () =>
    on(async (w) => {
      await w.closeTheWorker()
      expect(w.told()).toEqual([])
      await w.removeInSettings()
      await vi.waitFor(() => expect(w.told()).toHaveLength(1))
      await w.check()
      expect(w.told()).toHaveLength(1)
    }, true))

  it('takes the answer in once when the server is added again', () =>
    on(async (w) => {
      w.remove()
      await w.check()
      w.finishThere()
      w.addAgain()
      await w.check()
      await vi.waitFor(() => expect(w.answers()).toHaveLength(1))
      expect(await w.listed()).not.toContain('was removed')
      // Met again and idle, it was closed: its giver's question opens it, and it replies.
      await callOn(w.app, w.giver, 'message_agent', { agent: w.worker, text: 'Any news?' })
      await callOn(w.app, w.worker, 'reply_to_parent', {
        piece: w.piece()!.label,
        outcome: 'done',
        summary: 'They are wet.',
      })
      expect(w.piece()).toMatchObject({ state: 'answered', outcome: 'done' })
      expect(w.answers()).toHaveLength(1)
    }))

  it.each(['before', 'after'] as const)(
    'tells it once when BroCrew restarts %s it was told',
    (when) =>
      on(async (w) => {
        w.remove()
        if (when === 'after') {
          await w.check()
          await vi.waitFor(() => expect(w.told()).toHaveLength(1))
        }
        await w.restart()
        await w.check()
        await w.openTheGiver()
        await vi.waitFor(() => expect(w.told()).toHaveLength(1))
        await w.check()
        expect(w.told()).toHaveLength(1)
      }),
  )
})
