import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { ITS_SERVER_LOST_ITS_TURN } from '../src/shared/work-reconciliation'

/**
 * An agent on a server waits for a person's answer while this app is closed or its link is lost.
 * The request is still there to answer afterwards, and nothing but a press ever answers it.
 */

const OFFER = {
  action: 'Fictional command',
  detail: 'touch fictional.txt',
  availableDecisions: ['allow', 'deny', 'cancel'],
} as const

afterEach(() => {
  vi.restoreAllMocks()
})

describe.each(['codex', 'claude'] as const)('a waiting permission: %s', (provider) => {
  /** A conversation at work on its server, which has asked for nothing yet. */
  async function atWork(
    run: (on: {
      made: ReturnType<typeof fixture>
      id: string
      handle: FakeSessionHandle
      app: () => RuntimeHost
      sink: () => RecordingSink
      quit: () => Promise<void>
      /** Opens the app again after a quit while its server cannot be reached. */
      openWithoutItsServer: () => void
      /** Opens the app again after a quit, or gives it its link back, and meets the server. */
      back: (restarted?: boolean) => Promise<void>
      press: (requestId: string, outcome: 'allow' | 'deny') => Promise<unknown>
      cards: () => Promise<{ id: string; ordinal?: number | undefined }[]>
      /** The requests Waiting on you counts for a person. */
      waiting: () => Promise<string[]>
      rows: <T extends TranscriptEvent['type']>(type: T) => Extract<TranscriptEvent, { type: T }>[]
    }) => Promise<void>,
  ): Promise<void> {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = fixture('drop', [], undefined, provider)
    let app = made.host()
    let sink = new RecordingSink('webContents:1')
    let closed = false
    try {
      const id = await create(app, sink, made.connection.id, {}, provider)
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Look around.' })
      const handle = (await made.start.mock.results[0]!.value) as FakeSessionHandle
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
      await run({
        made,
        id,
        handle,
        app: () => app,
        sink: () => sink,
        quit: async () => {
          await app.recordOpenForQuit()
          await app.closeAll()
          made.close()
          closed = true
        },
        openWithoutItsServer: () => {
          app = made.host()
          sink = new RecordingSink('webContents:2')
          closed = false
        },
        back: async (restarted = false) => {
          if (!closed && sink.liveness.length > 0)
            await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
          made.nextLink(restarted)
          if (closed) {
            app = made.host()
            sink = new RecordingSink('webContents:2')
            closed = false
          }
          await vi.waitFor(async () => {
            const { liveness } = await app.checkServerStatus(id, sink)
            expect(liveness.state).not.toBe('disconnected')
          })
        },
        press: (requestId, outcome) =>
          executeRuntimeCommand(app, sink, {
            kind: 'respondPermission',
            sessionId: id,
            requestId,
            decision: { outcome },
          }),
        cards: async () => {
          const queue = await app.personsQueue()
          if ('refused' in queue) throw new Error(queue.refused)
          return (queue.pendingCards ?? []).map(({ asked, ordinal }) => ({ id: asked.id, ordinal }))
        },
        waiting: async () => {
          const queue = await app.personsQueue()
          if ('refused' in queue) throw new Error(queue.refused)
          return (queue.decisions?.rows ?? []).map(({ request }) => request.requestId)
        },
        rows: (type) =>
          made.world.store
            .events(id)
            .flatMap(({ event }) => (event.type === type ? [event as never] : [])),
      })
    } finally {
      if (!closed) {
        await app.recordOpenForQuit()
        await app.closeAll()
      }
      made.close()
      await made.world.cleanUp()
    }
  }

  const asked = async (sink: RecordingSink, id: string) =>
    vi.waitFor(() => expect(sink.find('permission_request')?.id).toBe(id))

  it('is not called over while its server cannot be reached', async () =>
    atWork(async ({ handle, id, app, sink, quit, openWithoutItsServer, back, press, cards }) => {
      const decision = handle.simulatePermission('one', OFFER)
      await asked(sink(), 'one')
      await quit()
      openWithoutItsServer()
      const look = { kind: 'look', sessionId: id } as const
      const away = await executeRuntimeCommand(app(), sink(), look)
      expect(away).toMatchObject({ handover: 'recorded', liveness: { state: 'disconnected' } })
      // Where the last life of a conversation ends, a window settles the cards before it.
      expect(away).not.toHaveProperty('liveFrom')
      await back()
      expect(await cards()).toMatchObject([{ id: 'one' }])
      expect(await press('one', 'allow')).toEqual({ outcome: 'taken' })
      expect(await decision).toMatchObject({ outcome: 'allow' })
    }))

  it.each([
    ['its link was lost', 'allow'],
    ['its link was lost', 'deny'],
    ['the app was closed', 'allow'],
    ['the app was closed', 'deny'],
  ] as const)('is open again after %s, and takes one %s', async (how, outcome) =>
    atWork(async ({ made, handle, sink, quit, back, press, cards, rows }) => {
      const decision = handle.simulatePermission('one', OFFER)
      const answered = vi.spyOn(handle, 'respondPermission')
      const interrupted = vi.spyOn(handle, 'interrupt')
      await asked(sink(), 'one')
      const before = await cards()
      if (how === 'the app was closed') await quit()
      else made.close()
      await back()
      expect(await cards()).toEqual(before)
      expect(answered).not.toHaveBeenCalled()
      expect(interrupted).not.toHaveBeenCalled()
      expect(await press('one', outcome)).toEqual({ outcome: 'taken' })
      expect(await decision).toMatchObject({ outcome })
      expect(await cards()).toEqual([])
      await expect(press('one', 'allow')).resolves.toMatchObject({ outcome: 'refused' })
      expect(rows('user_decision')).toMatchObject([{ requestId: 'one', outcome }])
      expect(rows('request_interrupted')).toEqual([])
    }),
  )

  it.each(['the app was closed', 'its link was lost', 'nobody knew the link was lost'] as const)(
    'first asked while %s, it is there to answer afterwards',
    async (how) =>
      atWork(async ({ made, handle, quit, back, press, cards, waiting, rows }) => {
        if (how === 'the app was closed') await quit()
        else if (how === 'its link was lost') made.close()
        else made.loseTheLinkUnnoticed()
        const decision = handle.simulatePermission('at-night', OFFER)
        await new Promise((resolve) => setTimeout(resolve, 20))
        await back()
        expect(await cards()).toMatchObject([{ id: 'at-night' }])
        expect(await waiting()).toEqual(['at-night'])
        expect(rows('permission_request')).toHaveLength(1)
        expect(rows('request_routed')).toMatchObject([{ requestId: 'at-night', to: 'a-person' }])
        expect(await press('at-night', 'allow')).toEqual({ outcome: 'taken' })
        expect(await decision).toMatchObject({ outcome: 'allow' })
        expect(await cards()).toEqual([])
        expect(await waiting()).toEqual([])
      }),
  )

  it.each([
    'its link was lost',
    'the app was closed',
    'it was asked while the app was closed',
  ] as const)('its own question through its program is still there after %s', async (how) =>
    atWork(async ({ made, handle, id, app, sink, quit, back, cards, rows }) => {
      const ask = () => handle.simulateUserInput('Which bread?', ['Rye', 'Wheat'])
      const early = how === 'it was asked while the app was closed' ? undefined : ask()
      if (early) await vi.waitFor(() => expect(sink().find('user_input_request')).toBeDefined())
      if (how === 'its link was lost') made.close()
      else await quit()
      const question = early ?? ask()
      await back()
      expect(await cards()).toMatchObject([{ id: question.id }])
      await executeRuntimeCommand(app(), sink(), {
        kind: 'respondUserInput',
        sessionId: id,
        requestId: question.id,
        response: { kind: 'answer', answers: { q0: ['Rye'] } },
      })
      expect(await question.answered).toEqual({ kind: 'answer', answers: { q0: ['Rye'] } })
      expect(await cards()).toEqual([])
      expect(rows('user_decision')).toMatchObject([{ requestId: question.id, outcome: 'answered' }])
    }),
  )

  it('keeps every open request apart', async () =>
    atWork(async ({ handle, sink, quit, back, press, cards, app, id }) => {
      const first = handle.simulatePermission('first', OFFER)
      const second = handle.simulatePermission('second', OFFER)
      const question = handle.simulateUserInput('Which bread?', ['Rye', 'Wheat'])
      await vi.waitFor(() => expect(sink().find('user_input_request')).toBeDefined())
      await quit()
      await back()
      expect((await cards()).map((card) => card.id)).toEqual(
        expect.arrayContaining(['first', 'second', question.id]),
      )
      expect(await press('second', 'deny')).toEqual({ outcome: 'taken' })
      expect(await second).toMatchObject({ outcome: 'deny' })
      expect(await press('first', 'allow')).toEqual({ outcome: 'taken' })
      expect(await first).toMatchObject({ outcome: 'allow' })
      await executeRuntimeCommand(app(), sink(), {
        kind: 'respondUserInput',
        sessionId: id,
        requestId: question.id,
        response: { kind: 'answer', answers: { q0: ['Rye'] } },
      })
      expect(await question.answered).toMatchObject({ kind: 'answer' })
      expect(await cards()).toEqual([])
    }))

  it('an answer that arrived as the link was lost counts once and stands on its card', async () =>
    atWork(async ({ made, handle, sink, back, press, cards, rows }) => {
      const decision = handle.simulatePermission('one', OFFER)
      await asked(sink(), 'one')
      const respond = handle.respondPermission.bind(handle)
      const answered = vi
        .spyOn(handle, 'respondPermission')
        .mockImplementationOnce(async (...answer) => {
          made.loseTheLinkUnnoticed()
          await respond(...answer)
        })
      await expect(press('one', 'allow')).rejects.toThrow()
      expect(await decision).toMatchObject({ outcome: 'allow' })
      // The card still shows it as open, so another button can be pressed meanwhile.
      await expect(press('one', 'deny')).rejects.toThrow()
      await back()
      expect(answered).toHaveBeenCalledOnce()
      expect(await cards()).toEqual([])
      expect(rows('user_decision')).toMatchObject([
        { requestId: 'one', outcome: 'allow', by: { who: 'a-person' } },
      ])
      expect(rows('request_interrupted')).toEqual([])
    }))

  it('a press that was refused is not what stands on the card', async () =>
    atWork(async ({ made, handle, sink, back, press, cards, rows }) => {
      const decision = handle.simulatePermission('one', {
        ...OFFER,
        availableDecisions: ['deny', 'cancel'],
      })
      await asked(sink(), 'one')
      expect(await press('one', 'allow')).toMatchObject({ outcome: 'refused' })
      const respond = handle.respondPermission.bind(handle)
      vi.spyOn(handle, 'respondPermission').mockImplementationOnce(async (...answer) => {
        made.loseTheLinkUnnoticed()
        await respond(...answer)
      })
      await expect(press('one', 'deny')).rejects.toThrow()
      expect(await decision).toMatchObject({ outcome: 'deny' })
      await back()
      expect(await cards()).toEqual([])
      expect(rows('user_decision')).toMatchObject([{ requestId: 'one', outcome: 'deny' }])
    }))

  it('a press that failed on its server is not recorded beside the one it took', async () =>
    atWork(async ({ made, handle, sink, back, press, rows }) => {
      const decision = handle.simulatePermission('one', OFFER)
      await asked(sink(), 'one')
      vi.spyOn(handle, 'respondPermission').mockRejectedValueOnce(new Error('Fictional failure.'))
      await expect(press('one', 'allow')).rejects.toThrow('Fictional failure.')
      expect(await press('one', 'deny')).toEqual({ outcome: 'taken' })
      expect(await decision).toMatchObject({ outcome: 'deny' })
      made.close()
      await back()
      expect(rows('user_decision')).toMatchObject([{ requestId: 'one', outcome: 'deny' }])
    }))

  it('an answer that never arrived leaves the card open for the next press', async () =>
    atWork(async ({ made, handle, sink, back, press, cards, rows }) => {
      const decision = handle.simulatePermission('one', OFFER)
      await asked(sink(), 'one')
      made.failNextWrite('respondPermission')
      await expect(press('one', 'allow')).rejects.toThrow()
      await back()
      expect(await cards()).toMatchObject([{ id: 'one' }])
      expect(await press('one', 'deny')).toEqual({ outcome: 'taken' })
      expect(await decision).toMatchObject({ outcome: 'deny' })
      expect(rows('user_decision')).toMatchObject([{ requestId: 'one', outcome: 'deny' }])
    }))

  it('a Stop pressed while the server is away wins', async () =>
    atWork(async ({ made, handle, id, app, sink, back, cards, waiting }) => {
      const decision = handle.simulatePermission('one', OFFER)
      const answered = vi.spyOn(handle, 'respondPermission')
      await asked(sink(), 'one')
      made.close()
      await vi.waitFor(() => expect(sink().liveness.at(-1)?.state).toBe('disconnected'))
      await executeRuntimeCommand(app(), sink(), { kind: 'interrupt', sessionId: id }).catch(
        () => {},
      )
      await back()
      expect(await decision).toMatchObject({ outcome: 'deny' })
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
      expect(await cards()).toEqual([])
      expect(await waiting()).toEqual([])
      expect(answered).not.toHaveBeenCalled()
      expect(made.world.store.lastEndedTurn(id)?.how).toBe('it-was-stopped')
    }))

  it.each(['archived', 'deleted'] as const)(
    'does not come back for a conversation %s meanwhile',
    async (act) =>
      atWork(async ({ made, handle, id, app, sink, cards, waiting }) => {
        void handle.simulatePermission('one', OFFER)
        const answered = vi.spyOn(handle, 'respondPermission')
        await asked(sink(), 'one')
        made.close()
        await vi.waitFor(() => expect(sink().liveness.at(-1)?.state).toBe('disconnected'))
        if (act === 'archived') await app().archiveConversation(id)
        else await app().deleteConversation(id, ['records'], sink())
        made.nextLink()
        for (let check = 0; check < 3; check += 1) await app().recheckDisconnectedServers()
        expect(await cards()).toEqual([])
        expect(await waiting()).toEqual([])
        expect(answered).not.toHaveBeenCalled()
      }),
  )

  it.each(['its link was lost', 'the app was closed'] as const)(
    'ends with its turn on an older server after %s, as before',
    async (how) =>
      atWork(async ({ made, handle, id, sink, quit, back, cards, rows }) => {
        const decision = handle.simulatePermission('one', OFFER)
        await asked(sink(), 'one')
        if (how === 'the app was closed') await quit()
        else made.close()
        const nextLink = made.nextLink
        made.nextLink = (restarted) => {
          const client = nextLink(restarted)
          const ask = client.ask.bind(client)
          vi.spyOn(client, 'ask').mockImplementation(async (op, args) => {
            if (op !== 'turn.reconnect') return ask(op, args)
            const { key } = args as { key: string }
            const reply = await ask<Record<string, unknown>>(op, { key })
            delete reply.open
            delete reply.answered
            return reply
          })
          return client
        }
        await back()
        expect(await decision).toMatchObject({ outcome: 'deny' })
        await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
        expect(await cards()).toEqual([])
        expect(rows('request_interrupted')).toEqual([
          { type: 'request_interrupted', requestId: 'one' },
        ])
      }),
  )

  it('says that its server lost the turn when it started again', async () =>
    atWork(async ({ handle, id, made, sink, quit, back, cards, rows }) => {
      void handle.simulatePermission('one', OFFER)
      await asked(sink(), 'one')
      await quit()
      await back(true)
      expect(await cards()).toEqual([])
      expect(made.world.store.theOpenTurn(id)).toBeNull()
      expect(rows('user_decision')).toEqual([])
      expect(rows('turn')).toMatchObject([
        {
          state: 'failed',
          providerFailure: { message: ITS_SERVER_LOST_ITS_TURN },
        },
      ])
    }))
})
