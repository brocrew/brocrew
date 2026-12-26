import { ResumeError } from '@brobot2/runtime'
import type { StartOptions } from '@brobot2/runtime'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import { transcriptEventForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { incidentSays } from '../src/renderer/src/lib/work-waits'
import { create, fixture } from './lib/a-server-conversation'
import { fixtureProviderConfig, RecordingSink } from './lib/host-fixture'

/**
 * A server that restarts loses the turns it ran. Each is shown to a person as work to look at, and
 * the app never goes on with one by itself.
 */

const SAYS =
  /with .+: some steps may be missing in the conversation\. The work may already be done: ask the agent what it did\.$/

afterEach(() => {
  vi.restoreAllMocks()
})

describe.each(['codex', 'claude'] as const)('a turn its server’s restart ended: %s', (provider) => {
  async function onAServer(
    run: (on: {
      made: ReturnType<typeof fixture>
      app: () => RuntimeHost
      sink: RecordingSink
      /** A conversation there that answered nothing yet, or none was asked of it. */
      begin: (words?: string) => Promise<{ id: string; handle: FakeSessionHandle }>
      /** The server starts again, seen by the open app or by the next one. */
      restart: (how: 'the app was open' | 'the app was closed') => Promise<void>
      openAgain: () => Promise<void>
      listed: () => Promise<{ holder: string; says: string }[]>
    }) => Promise<void>,
  ): Promise<void> {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = fixture('drop', [], undefined, provider)
    const sink = new RecordingSink('webContents:1')
    const open = () =>
      made.host(
        false,
        {},
        { turnsTheAppCut: turnsTheAppCutIn(made.world.db), statesMoved: () => {} },
      )
    let app = open()
    const begun: string[] = []
    const close = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    }
    try {
      await run({
        made,
        app: () => app,
        sink,
        begin: async (words) => {
          const id = await create(app, sink, made.connection.id, {}, provider)
          begun.push(id)
          const handle = (await made.start.mock.results.at(-1)!.value) as FakeSessionHandle
          if (words !== undefined) {
            await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: words })
            await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
          }
          return { id, handle }
        },
        restart: async (how) => {
          if (how === 'the app was closed') await close()
          made.close()
          if (how === 'the app was closed') app = open()
          else await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
          made.nextLink(true)
          // A check already under way on the lost link answers first; the app asks again by itself.
          await vi.waitFor(async () => {
            await app.recheckDisconnectedServers()
            for (const id of begun) expect(made.world.store.theOpenTurn(id)).toBeNull()
          })
        },
        openAgain: async () => {
          await close()
          app = open()
          await app.recheckDisconnectedServers()
          await new Promise((resolve) => setTimeout(resolve, 100))
        },
        listed: async () => {
          const queue = await app.personsQueue()
          if ('refused' in queue) throw new Error(queue.refused)
          return (queue.incidents?.rows ?? []).map((one) => ({
            holder: one.holder,
            says: incidentSays(one, Date.now()),
          }))
        },
      })
    } finally {
      await close()
      made.close()
      await made.world.cleanUp()
    }
  }

  const AT_WORK_OR_WAITING = [
    ['at work', 'the app was open'],
    ['at work', 'the app was closed'],
    ['waiting for a permission', 'the app was open'],
    ['waiting for a permission', 'the app was closed'],
  ] as const

  async function asks(handle: FakeSessionHandle, sink: RecordingSink): Promise<void> {
    void handle.simulatePermission('one', {
      action: 'Fictional command',
      detail: 'touch fictional.txt',
      availableDecisions: ['allow', 'deny', 'cancel'],
    })
    await vi.waitFor(() => expect(sink.find('permission_request')).toBeDefined())
  }

  it.each(AT_WORK_OR_WAITING)('is listed once for an agent %s while %s', async (doing, how) =>
    onAServer(async ({ app, sink, begin, restart, listed }) => {
      const { id, handle } = await begin('Look around.')
      if (doing === 'waiting for a permission') await asks(handle, sink)
      expect(await listed()).toEqual([])
      await restart(how)
      await vi.waitFor(async () =>
        expect(await listed()).toEqual([{ holder: id, says: expect.stringMatching(SAYS) }]),
      )
      for (let check = 0; check < 3; check += 1) await app().checkServerStatus(id, sink)
      expect(await listed()).toHaveLength(1)
    }),
  )

  it.each(AT_WORK_OR_WAITING)(
    'says in one line what may be missing and what to do, for an agent %s while %s',
    async (doing, how) =>
      onAServer(async ({ made, sink, begin, restart }) => {
        const { id, handle } = await begin('Look around.')
        if (doing === 'waiting for a permission') await asks(handle, sink)
        await restart(how)
        const transcript = createTranscript()
        for (const { event } of made.world.store.events(id))
          applyEvent(transcript, transcriptEventForDisplay(event, provider))
        const lines = transcript.items.filter(
          (one) => one.kind === 'notice' && one.level !== 'info',
        )
        expect(lines).toEqual([
          expect.objectContaining({
            text: 'Some steps may be missing here, and the work may already be done. Ask the agent what it did.',
          }),
        ])
      }),
  )

  it('is never gone on with by the app itself, not after it starts again either', async () =>
    onAServer(async ({ made, begin, restart, openAgain, listed }) => {
      const { id } = await begin('Look around.')
      await restart('the app was closed')
      await openAgain()
      await openAgain()
      expect(made.start).toHaveBeenCalledOnce()
      expect(made.resume).not.toHaveBeenCalled()
      const turns = made.world.store.events(id).filter(({ event }) => event.type === 'user_turn')
      expect(turns).toHaveLength(1)
      expect(await listed()).toEqual([{ holder: id, says: expect.stringMatching(SAYS) }])
    }))

  it.each([
    ['its server was set up anew', 'it can be taken back'],
    ['its session file on this computer is gone', 'it can be taken back'],
    ['its server was set up anew', 'it cannot be taken back'],
  ] as const)(
    'says to start a new conversation when %s, and leaves the words in the box: %s',
    async (gone, takenBack) =>
      onAServer(async ({ app, sink, made, begin, restart, openAgain }) => {
        const isHere = gone === 'its session file on this computer is gone'
        const id = isHere
          ? await create(app(), sink, `${provider}:sign-in`, {}, provider)
          : (await begin('Look around.')).id
        if (isHere) {
          await executeRuntimeCommand(app(), sink, { kind: 'send', sessionId: id, text: 'Look.' })
          await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
          await executeRuntimeCommand(app(), sink, { kind: 'interrupt', sessionId: id })
          await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
          await openAgain()
        } else await restart('the app was open')
        if (takenBack === 'it cannot be taken back')
          vi.spyOn(app(), 'cancelQueuedMessage').mockRejectedValue(new Error('fictional: too late'))
        made.resume.mockImplementation(async (ref) => {
          throw new ResumeError(ref, 'fictional: no such session', { noSuchSession: true })
        })
        const words = { sessionId: id, text: 'Where were you?' }
        const waiting = () => made.world.store.messagesWaitingIn(id)
        if (takenBack === 'it cannot be taken back') {
          await expect(
            executeRuntimeCommand(app(), sink, { kind: 'send', ...words }),
          ).rejects.toThrow('start a new conversation')
          expect(app().cancelQueuedMessage).toHaveBeenCalledOnce()
          return
        }
        // Pressed in a window that shows it as ended: not sent, so its words stay in the box.
        expect(
          await executeRuntimeCommand(app(), sink, {
            kind: 'startAndSend',
            launchKey: 'one',
            ...words,
          }),
        ).toMatchObject({ notSent: { said: expect.stringContaining('start a new conversation') } })
        expect(waiting()).toEqual([])
        // Pressed in one that does not know that yet: refused, which leaves them there too.
        await expect(
          executeRuntimeCommand(app(), sink, { kind: 'send', ...words }),
        ).rejects.toThrow('start a new conversation')
        expect(waiting()).toEqual([])
        const lines = made.world.store
          .events(id)
          .flatMap(({ event }) => (event.type === 'error' ? [event.presentation?.message] : []))
        expect(lines).toContain('This can’t go on here. Start a new conversation.')
        expect(lines).not.toContain('Couldn’t start. Write to try again.')
      }),
  )

  it('is no longer listed once the conversation goes on', async () =>
    onAServer(async ({ app, sink, made, begin, restart, listed }) => {
      const { id } = await begin('Look around.')
      await restart('the app was open')
      await vi.waitFor(async () => expect(await listed()).toHaveLength(1))
      await executeRuntimeCommand(app(), sink, { kind: 'resume', sessionId: id })
      await executeRuntimeCommand(app(), sink, {
        kind: 'send',
        sessionId: id,
        text: 'Where were you?',
      })
      await vi.waitFor(async () => expect(await listed()).toEqual([]))
      expect(made.world.store.theOpenTurn(id)).not.toBeNull()
    }))

  it('is listed for each agent that was at work, and for none that was idle', async () =>
    onAServer(async ({ begin, restart, listed }) => {
      const first = await begin('Look around.')
      const idle = await begin()
      const second = await begin('Look there too.')
      await restart('the app was closed')
      await vi.waitFor(async () => expect(await listed()).toHaveLength(2))
      await new Promise((resolve) => setTimeout(resolve, 100))
      const holders = (await listed()).map(({ holder }) => holder)
      expect(holders.sort()).toEqual([first.id, second.id].sort())
      expect(holders).not.toContain(idle.id)
    }))

  it.each([
    ['a person had stopped it', 'stayed open', true],
    ['nobody had stopped it', 'stayed open', false],
    ['a person had stopped it', 'was opened again before that', true],
    ['nobody had stopped it', 'was opened again before that', false],
  ] as const)(
    'is told once to the agent that gave the work: %s, the app %s',
    async (_when, how, stopped) =>
      onAServer(async ({ made, app, sink, begin, restart, openAgain }) => {
        const { store } = made.world
        const { id } = await begin()
        const beside = new RecordingSink('webContents:2')
        const giver = await create(app(), beside, `${provider}:sign-in`, {}, provider)
        const given = await app().giveWork(
          {
            profile: 'brobot',
            to: id,
            title: 'Fictional count',
            brief: 'Count the fictional spoons.',
            definition_of_done: 'They are counted.',
          },
          { ownerId: agentCallerId(giver) },
        )
        expect(given).toMatchObject({ ok: true })
        await vi.waitFor(() => expect(store.theOpenTurn(id)).not.toBeNull())
        const stop = async () => {
          if (stopped)
            await executeRuntimeCommand(app(), sink, { kind: 'interrupt', sessionId: id })
        }
        if (how === 'stayed open') {
          made.close()
          await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
          await stop()
          await restart('the app was open')
        } else {
          made.loseTheLinkUnnoticed()
          await openAgain()
          app()['deps'].readProviderConfig = fixtureProviderConfig
          vi.spyOn(FakeRuntime.prototype, 'resume').mockImplementation(function (
            this: FakeRuntime,
            _ref,
            options,
          ) {
            return this.start(options as StartOptions)
          })
          await app().resumeSession(giver, beside)
          await stop()
          made.close()
          made.nextLink(true)
          await vi.waitFor(async () => {
            await app().recheckDisconnectedServers()
            expect(store.theOpenTurn(id)).toBeNull()
          })
        }
        const told = () =>
          store
            .events(giver)
            .flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
            .filter((text) => text.includes('Fictional count'))
        await vi.waitFor(() => expect(told()).toHaveLength(1))
        const says = stopped
          ? 'is not being worked on: it was stopped, by a person'
          : 'may have finished, but its server no longer has its last turn'
        expect(told()[0]).toContain(says)
        if (stopped) expect(told()[0]).not.toContain('may have finished')
        await app().recheckDisconnectedServers()
        expect(told()).toHaveLength(1)
      }),
  )

  it('is not listed when a person had stopped it', async () =>
    onAServer(async ({ made, app, sink, begin, restart, listed }) => {
      const { id } = await begin('Look around.')
      made.close()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      await executeRuntimeCommand(app(), sink, { kind: 'interrupt', sessionId: id })
      await restart('the app was open')
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(await listed()).toEqual([])
    }))
})
