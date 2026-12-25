import type { StartOptions } from '@brobot2/runtime'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { fixtureProviderConfig, RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.restoreAllMocks()
})

const WET = 'They are all wet now.'

const settled = () => new Promise((done) => setTimeout(done, 400))

type GiverIs = 'open and idle' | 'open, and let go by its server' | 'closed'

/** A giver on a server, and the agent on this computer it gave work to, at work on it. */
async function giverOnAServer(provider: 'codex' | 'claude') {
  const f = fixture('normal', [], undefined, provider)
  const app = f.host()
  const { store } = f.world
  const sink = new RecordingSink('webContents:1')
  const command = (one: object) => executeRuntimeCommand(app, sink, one)
  const giver = await create(app, sink, f.connection.id, undefined, provider)
  const started = vi.spyOn(FakeRuntime.prototype, 'start')
  const worker = await create(app, sink, `${provider}:sign-in`, undefined, provider)
  const handle = (await started.mock.results[0]!.value) as FakeSessionHandle
  handle.holdNextTurn()
  await agentToolsFor(app, giver)
    .tools.find((one) => one.name === 'give_work')!
    .call({
      profile: 'brobot',
      to: worker,
      title: 'Plants',
      brief: 'Water the fictional plants.',
      definition_of_done: 'They are wet.',
    })
  await vi.waitFor(() => expect(handle.status()).toBe('working'))
  return {
    f,
    app,
    giver,
    worker,
    command,
    stopTheWork: async () => {
      await command({ kind: 'interrupt', sessionId: worker })
      await settled()
      expect(store.piecesOwnedBy(worker)[0]).toMatchObject({ state: 'stalled' })
    },
    theWorkGoesOn: async () => {
      handle.holdNextTurn()
      await command({ kind: 'send', sessionId: worker, text: 'Go on.' })
      await settled()
      expect(store.piecesOwnedBy(worker)[0]).toMatchObject({ state: 'working' })
    },
    loseTheServer: async (giverIs: GiverIs) => {
      if (giverIs === 'closed') await app.close(giver, sink)
      // A server that notices the loss lets an idle conversation go; asleep, it doesn't notice.
      if (giverIs === 'open, and let go by its server') f.client.close()
      else f.loseTheLinkUnnoticed()
      await settled()
    },
    /** The agent goes on with the work after all, and hands it back. */
    reply: () =>
      agentToolsFor(app, worker)
        .tools.find((one) => one.name === 'reply_to_parent')!
        .call({ piece: store.piecesOwnedBy(worker)[0]!.label, outcome: 'done', summary: WET }),
    heardTheReply: () =>
      store
        .events(giver)
        .filter(({ event }) => event.type === 'user_turn' && event.text.includes(WET)).length,
    serverIsBack: async () => {
      f.nextLink()
      await app.recheckDisconnectedServers()
      await settled()
    },
    check: async () => {
      await app.recheckDisconnectedServers()
      await settled()
    },
    /** How often the giver was told that its work stopped. */
    told: () =>
      store
        .events(giver)
        .filter(
          ({ event }) =>
            event.type === 'user_turn' && /Plants with .* is not being worked on/.test(event.text),
        ).length,
    done: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    },
  }
}

describe.each(
  (['codex', 'claude'] as const).flatMap((provider) =>
    (['open and idle', 'open, and let go by its server', 'closed'] as const).map(
      (giverIs) => [provider, giverIs] as const,
    ),
  ),
)('a giver whose server is away: %s, %s', (provider, giverIs) => {
  const on = async (then: (w: Awaited<ReturnType<typeof giverOnAServer>>) => Promise<void>) => {
    const w = await giverOnAServer(provider)
    try {
      await then(w)
    } finally {
      await w.done()
    }
  }

  it('hears once that its work stopped, when its server is back', () =>
    on(async (w) => {
      await w.loseTheServer(giverIs)
      await w.stopTheWork()
      await w.check()
      expect(w.told()).toBe(0)
      await w.serverIsBack()
      expect(w.told()).toBe(1)
      await w.check()
      expect(w.told()).toBe(1)
    }))

  it('still hears the reply after it heard of the stop', () =>
    on(async (w) => {
      await w.loseTheServer(giverIs)
      await w.stopTheWork()
      await w.serverIsBack()
      expect(w.told()).toBe(1)
      await w.theWorkGoesOn()
      await w.reply()
      await vi.waitFor(() => expect(w.heardTheReply()).toBe(1))
      expect(w.told()).toBe(1)
    }))

  it('hears nothing when the work goes on again before that', () =>
    on(async (w) => {
      await w.loseTheServer(giverIs)
      await w.stopTheWork()
      await w.theWorkGoesOn()
      await w.serverIsBack()
      expect(w.told()).toBe(0)
    }))

  it('hears it once when the work stopped twice before that', () =>
    on(async (w) => {
      await w.loseTheServer(giverIs)
      await w.stopTheWork()
      await w.theWorkGoesOn()
      await w.stopTheWork()
      await w.serverIsBack()
      expect(w.told()).toBe(1)
    }))
})

it.each(['codex', 'claude'] as const)(
  'does not start a closed giver that was archived meanwhile: %s',
  async (provider) => {
    const w = await giverOnAServer(provider)
    try {
      await w.loseTheServer('closed')
      await w.stopTheWork()
      await w.command({ kind: 'archiveConversation', sessionId: w.giver })
      await w.serverIsBack()
      expect(w.told()).toBe(0)
      expect(w.f.resume).not.toHaveBeenCalled()
    } finally {
      await w.done()
    }
  },
)

it.each(['codex', 'claude'] as const)(
  'does not start a closed giver a person had stopped: %s',
  async (provider) => {
    const w = await giverOnAServer(provider)
    const { store } = w.f.world
    try {
      const handle = (await w.f.start.mock.results[0]!.value) as FakeSessionHandle
      handle.holdNextTurn()
      await w.command({ kind: 'send', sessionId: w.giver, text: 'Look out of the window.' })
      await vi.waitFor(() => expect(store.theOpenTurn(w.giver)).not.toBeNull())
      await w.command({ kind: 'interrupt', sessionId: w.giver })
      await vi.waitFor(() => expect(store.theOpenTurn(w.giver)).toBeNull())
      expect(store.lastAskToStop(w.giver)).toMatchObject({ by: 'a-person' })
      await w.loseTheServer('closed')
      await w.stopTheWork()
      await w.serverIsBack()
      expect(w.told()).toBe(0)
      expect(w.f.resume).not.toHaveBeenCalled()
    } finally {
      await w.done()
    }
  },
)

const ASKED_AGAIN = "the next check doesn't start it for nothing"

describe.each(['codex', 'claude'] as const)('a giver on a server that was away: %s', (provider) => {
  const on = async (then: (w: Awaited<ReturnType<typeof giverOnAServer>>) => Promise<void>) => {
    const w = await giverOnAServer(provider)
    try {
      await then(w)
    } finally {
      await w.done()
    }
  }
  const person = new RecordingSink('webContents:2')

  it.each(['before', 'after'] as const)(
    `is told as a person opens it, and closed %s the next check: ${ASKED_AGAIN}`,
    (closed) =>
      on(async (w) => {
        await w.loseTheServer('closed')
        await w.stopTheWork()
        w.f.nextLink()
        await w.app.resumeSession(w.giver, person)
        await settled()
        expect(w.told()).toBe(1)
        if (closed === 'after') await w.check()
        await w.app.close(w.giver, person)
        await settled()
        const started = w.f.resume.mock.calls.length
        await w.check()
        await w.check()
        expect(w.f.resume).toHaveBeenCalledTimes(started)
        expect(w.told()).toBe(1)
      }),
  )

  it(`was told before, and its server let it go: when the same work stops again, ${ASKED_AGAIN}`, () =>
    on(async (w) => {
      await w.stopTheWork()
      expect(w.told()).toBe(1)
      await w.loseTheServer('open, and let go by its server')
      await w.theWorkGoesOn()
      await w.stopTheWork()
      await w.serverIsBack()
      expect(w.told()).toBe(1)
      expect(w.f.resume).not.toHaveBeenCalled()
    }))

  it('hears it once when the link breaks as the notice is prepared', () =>
    on(async (w) => {
      const queue = w.app.queueMessage.bind(w.app)
      const cut = vi.spyOn(w.app, 'queueMessage').mockImplementation((...asked) => {
        if (asked[0] === w.giver && asked[4] === 'notice') {
          cut.mockRestore()
          w.f.loseTheLinkUnnoticed()
        }
        return queue(...asked)
      })
      await w.stopTheWork()
      expect(w.told()).toBe(0)
      await w.serverIsBack()
      await w.check()
      expect(w.told()).toBe(1)
    }))

  it('hears it as it is met again after BroCrew was reopened while its server was away', () =>
    on(async (w) => {
      await w.loseTheServer('open and idle')
      await w.app.recordOpenForQuit()
      await w.app.closeAll()
      const app = w.f.host()
      app['deps'].readProviderConfig = fixtureProviderConfig
      vi.spyOn(FakeRuntime.prototype, 'resume').mockImplementation(function (
        this: FakeRuntime,
        _ref,
        options,
      ) {
        return this.start(options as StartOptions)
      })
      try {
        await settled()
        const started = vi.spyOn(FakeRuntime.prototype, 'start')
        await app.resumeSession(w.worker, person)
        const handle = (await started.mock.results.at(-1)!.value) as FakeSessionHandle
        handle.holdNextTurn()
        const say = (one: object) => executeRuntimeCommand(app, person, one)
        await say({ kind: 'send', sessionId: w.worker, text: 'Go on.' })
        await settled()
        await say({ kind: 'interrupt', sessionId: w.worker })
        await settled()
        expect(w.f.world.store.piecesOwnedBy(w.worker)[0]).toMatchObject({ state: 'stalled' })
        expect(w.told()).toBe(0)
        w.f.nextLink()
        await app.recheckDisconnectedServers()
        await settled()
        expect(w.told()).toBe(1)
        await app.recheckDisconnectedServers()
        expect(w.told()).toBe(1)
      } finally {
        await app.recordOpenForQuit()
        await app.closeAll()
      }
    }))
})
