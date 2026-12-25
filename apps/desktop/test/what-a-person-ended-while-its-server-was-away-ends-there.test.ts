import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { create, fixture } from './lib/a-server-conversation'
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

    beforeEach(async () => {
      made = fixture('drop', [], undefined, provider)
      app = made.host(false, { closeDrainTimeoutMs: 200 })
      sink = new RecordingSink('webContents:1')
      inATurn = await create(app, sink, made.connection.id, undefined, provider)
      await command({ kind: 'send', sessionId: inATurn, text: 'Look out of the window.' })
      atRest = await create(app, sink, made.connection.id, undefined, provider)
      there = (await Promise.all(
        made.start.mock.results.map(({ value }) => value as Promise<unknown>),
      )) as FakeSessionHandle[]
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

    it.each(['with the link lost', 'archived before'])(
      'deleted, %s: it is gone at once',
      async (how) => {
        await theLinkIsLost()
        if (how === 'archived before') await archive()
        for (const id of both())
          expect(await remove(id)).toMatchObject({ done: true, recordsKept: null })
        expect(kept()).toEqual([])
      },
    )
  },
)
