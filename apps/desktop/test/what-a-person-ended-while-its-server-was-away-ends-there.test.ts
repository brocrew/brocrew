import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { LeftOnAServer } from '../src/main/runtime/host-dependencies'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { fixture, oneInATurnAndOneAtRest } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

describe.each(['codex', 'claude'] as const)(
  'ended by a person while its server is away: %s',
  (provider) => {
    let made: ReturnType<typeof fixture>
    let app: RuntimeHost
    let sink: RecordingSink
    let inATurn: string
    let atRest: string
    let there: FakeSessionHandle[]
    let send: MockInstance<FakeSessionHandle['send']>
    const command = (one: object) => executeRuntimeCommand(app, sink, one)
    const both = () => [inATurn, atRest]
    const runThere = () => there.filter((one) => one.status() !== 'ended').length
    const archive = async () => {
      for (const sessionId of both())
        expect(await command({ kind: 'archiveConversation', sessionId })).toMatchObject({
          done: true,
        })
    }
    let left: readonly LeftOnAServer[]
    let noRoom: boolean
    const opened = () =>
      made.host(
        false,
        { closeDrainTimeoutMs: 200 },
        {
          leftOnServers: {
            read: () => left,
            write: (now) => {
              if (noRoom) throw new Error('fictional: no space left')
              left = now
            },
          },
        },
      )
    const openAgain = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      app = opened()
    }
    const remove = (sessionId: string) =>
      command({ kind: 'deleteConversation', sessionId, parts: ['records'] })
    const kept = () => both().filter((id) => made.world.store.recordedOne(id) !== null)
    const listed = async () => {
      const listing = await app.listConversations()
      if ('refused' in listing) throw new Error(listing.refused)
      return listing.resumable.map(({ sessionId }) => sessionId)
    }
    const theLinkIsLost = async () => {
      made.loseTheLinkUnnoticed()
      await vi.waitFor(async () => {
        for (const sessionId of both())
          expect(await command({ kind: 'look', sessionId })).toMatchObject({
            liveness: { state: 'disconnected' },
          })
      })
    }
    // As the look every 30 seconds, which asks for each it still waits for.
    const theServerIsBack = async () => {
      made.nextLink()
      await app['serverConversations'].retryDisconnected()
    }

    const theServerIsRemoved = () =>
      Object.assign(made.door, {
        serverFor: () => undefined,
        removed: (_of: string, id: string) =>
          id === made.connection.id ? made.connection : undefined,
      })

    beforeEach(async () => {
      made = fixture('drop', [], undefined, provider)
      left = []
      noRoom = false
      app = opened()
      sink = new RecordingSink('webContents:1')
      ;({ inATurn, atRest, there } = await oneInATurnAndOneAtRest(made, app, sink, provider))
      expect(runThere()).toBe(2)
      send = vi.spyOn(FakeSessionHandle.prototype, 'send')
    })

    afterEach(async () => {
      send.mockRestore()
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    })

    it('archived with the link lost: it leaves the list, and ends there once its server is back', async () => {
      await theLinkIsLost()
      await archive()
      expect(await listed()).toEqual([])
      // It is no longer this window's, also when the window is loaded again.
      expect(await command({ kind: 'attachOpen' })).toEqual([])
      expect(runThere()).toBe(2)
      await theServerIsBack()
      expect(runThere()).toBe(0)
      expect(await listed()).toEqual([])
      expect(app.unclaimedSessions()).toEqual([])
      expect(send).not.toHaveBeenCalled()
    })

    it('archived in one window: another that has it open hears of its end there', async () => {
      await theLinkIsLost()
      const another = new RecordingSink('webContents:2')
      await executeRuntimeCommand(app, another, { kind: 'archiveConversation', sessionId: inATurn })
      const heard = () =>
        sink.messages.filter(
          ({ sessionId, event }) =>
            sessionId === inATurn && event.type === 'status' && event.state === 'ended',
        )
      expect(heard()).toEqual([])
      await theServerIsBack()
      expect(heard()).toMatchObject([{ notHeldHere: true }])
    })

    it('archived before anybody here noticed that the link is dead: the same', async () => {
      made.theLinkGoesSilent()
      await archive()
      expect(runThere()).toBe(2)
      await theLinkIsLost()
      await theServerIsBack()
      expect(runThere()).toBe(0)
    })

    it.each([
      ['before its server is back', false],
      ['once its server is back', true],
    ])(
      'archived, and restored %s: what waits goes in once, to its next program',
      async (_when, backFirst) => {
        await command({ kind: 'queueMessage', sessionId: inATurn, text: 'Water the plants.' })
        send.mockClear()
        await theLinkIsLost()
        await archive()
        if (backFirst) await theServerIsBack()
        expect(send).not.toHaveBeenCalled()
        expect(await command({ kind: 'restoreConversation', sessionId: inATurn })).toMatchObject({
          done: true,
        })
        if (!backFirst) await theServerIsBack()
        await vi.waitFor(() => expect(send).toHaveBeenCalled())
        expect(runThere()).toBe(0)
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(send).toHaveBeenCalledOnce()
        expect(there).not.toContain(send.mock.contexts[0])
        expect(send.mock.calls[0]![0]).toContain('Water the plants.')
      },
    )

    it('archived with a server that answers: it is closed as ever', async () => {
      await archive()
      expect(runThere()).toBe(0)
      expect(app.unclaimedSessions()).toEqual([])
    })

    it.each(['the link was lost', 'it was archived before', 'BroCrew was opened again'])(
      'deleted, %s: it is gone at once, and ends there once its server is back',
      async (how) => {
        await theLinkIsLost()
        if (how === 'it was archived before') await archive()
        if (how === 'BroCrew was opened again') await openAgain()
        for (const id of both())
          expect(await remove(id)).toMatchObject({ done: true, recordsKept: null })
        expect(kept()).toEqual([])
        expect(runThere()).toBe(2)
        // Nothing of the conversation: Claude or Codex, which server, and its number there.
        expect(left).toEqual(
          both().map(() => ({
            provider,
            connectionId: made.connection.id,
            serverSessionKey: expect.stringMatching(/^[0-9a-f-]{36}(\.\d+)?$/),
          })),
        )
        // BroCrew may be closed before that.
        await openAgain()
        await theServerIsBack()
        expect(runThere()).toBe(0)
        expect(left).toEqual([])
      },
    )

    it('deleted with a server that answers: it is closed as ever, and nothing is kept', async () => {
      for (const id of both()) expect(await remove(id)).toMatchObject({ done: true })
      expect(runThere()).toBe(0)
      await vi.waitFor(() => expect(left).toEqual([]))
    })

    it.each(['once BroCrew has looked', 'before BroCrew looks again'])(
      'a delete that fails, and a message %s: its agent works on, and nothing is kept',
      async (when) => {
        await theLinkIsLost()
        vi.spyOn(made.world.store, 'deleteTheTree').mockImplementationOnce(() => {
          throw new Error('fictional: the database refused')
        })
        expect(await remove(atRest)).toMatchObject({ recordsKept: expect.any(String) })
        expect(left).toEqual([])
        if (when === 'once BroCrew has looked') await theServerIsBack()
        else made.nextLink()
        send.mockClear()
        await command({ kind: 'send', sessionId: atRest, text: 'Water the plants.' })
        await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
        await app['serverConversations'].retryDisconnected()
        expect((send.mock.contexts[0] as FakeSessionHandle).status()).not.toBe('ended')
      },
    )

    it('deleted while the note cannot be written: it is gone, and ends there in this run', async () => {
      await theLinkIsLost()
      noRoom = true
      expect(await remove(inATurn)).toMatchObject({ done: true, recordsKept: null })
      expect(left).toEqual([])
      const before = runThere()
      await theServerIsBack()
      expect(runThere()).toBeLessThan(before)
    })

    it('deleted once its server was removed: nothing is kept', async () => {
      await theLinkIsLost()
      theServerIsRemoved()
      await remove(inATurn)
      expect(left).toEqual([])
    })

    it('deleted, and its server is removed before it is back: nothing is kept any longer', async () => {
      await theLinkIsLost()
      await remove(inATurn)
      expect(left).toHaveLength(1)
      theServerIsRemoved()
      await app['serverConversations'].retryDisconnected()
      expect(left).toEqual([])
    })
  },
)
