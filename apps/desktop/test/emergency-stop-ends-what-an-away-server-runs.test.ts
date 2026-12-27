import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { pauseKeptIn } from '../src/main/update-settings'
import { deferredRelease } from './helpers/test-timing'
import { fixture, oneInATurnAndOneAtRest } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const NO_ANSWER_AFTER_MS = 200

// One conversation is in a turn there and one is at rest, whose commands may still run: a close
// ends the program there, and every command with it.
describe.each(['codex', 'claude'] as const)(
  'Emergency stop with a server that is away: %s',
  (provider) => {
    let made: ReturnType<typeof fixture>
    let app: RuntimeHost
    let sink: RecordingSink
    let inATurn: string
    let atRest: string
    /** The programs of both on their server, as it holds them. */
    let there: FakeSessionHandle[]
    let send: MockInstance<FakeSessionHandle['send']>
    const command = (one: object) => executeRuntimeCommand(app, sink, one)
    const opened = () =>
      made.host(
        false,
        { closeDrainTimeoutMs: NO_ANSWER_AFTER_MS },
        { pause: pauseKeptIn(made.world.folder) },
      )
    const press = () => command({ kind: 'pause', act: 'endProcesses' })
    const both = () => [inATurn, atRest]
    const quit = async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    }
    const saysOf = (id: string) =>
      sink.livenessMessages.filter(({ sessionId }) => sessionId === id).at(-1)?.liveness
    const theLinkIsLost = async () => {
      made.loseTheLinkUnnoticed()
      await vi.waitFor(() => {
        for (const id of both()) expect(saysOf(id)?.state).toBe('disconnected')
      })
    }
    const theServerIsBack = async () => {
      made.nextLink()
      for (const id of both()) await app.checkServerStatus(id, sink)
    }
    const runThere = () => there.filter((one) => one.status() !== 'ended').length
    const nothingRunsThere = () => expect(runThere()).toBe(0)
    const shown = async (id: string) =>
      ((await command({ kind: 'look', sessionId: id })) as { liveness: object }).liveness

    beforeEach(async () => {
      made = fixture('drop', [], undefined, provider)
      app = opened()
      sink = new RecordingSink('webContents:1')
      ;({ inATurn, atRest, there } = await oneInATurnAndOneAtRest(made, app, sink, provider))
      expect(runThere()).toBe(2)
      send = vi.spyOn(FakeSessionHandle.prototype, 'send')
    })

    afterEach(async () => {
      send.mockRestore()
      await quit()
      made.close()
      await made.world.cleanUp()
    })

    it('the link was lost: says that a stop was asked, and ends both once it is back', async () => {
      await theLinkIsLost()
      await press()
      for (const id of both())
        expect(saysOf(id)).toMatchObject({ state: 'disconnected', stopRequested: true })
      expect(made.world.store.lastAskToStop(inATurn)).toMatchObject({ by: 'a-person' })
      expect(made.world.store.lastAskToStop(atRest)).toBeNull()
      expect(runThere()).toBe(2)
      await theServerIsBack()
      nothingRunsThere()
      await command({ kind: 'pause', act: 'resume' })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(send).not.toHaveBeenCalled()
      for (const id of both()) expect(await shown(id)).not.toHaveProperty('stopRequested')
    })

    it('Resume before the server is back: what waits goes in once, to its next program', async () => {
      await command({ kind: 'queueMessage', sessionId: inATurn, text: 'Water the plants.' })
      send.mockClear()
      await theLinkIsLost()
      await press()
      await command({ kind: 'pause', act: 'resume' })
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(send).not.toHaveBeenCalled()
      await theServerIsBack()
      await vi.waitFor(() => expect(send).toHaveBeenCalled())
      nothingRunsThere()
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(send).toHaveBeenCalledOnce()
      expect(there).not.toContain(send.mock.contexts[0])
      expect(send.mock.calls[0]![0]).toContain('Water the plants.')
      expect(made.world.store.messagesWaitingIn(inATurn)).toEqual([])
    })

    it('nobody here has noticed yet that the link is dead: the same', async () => {
      made.theLinkGoesSilent()
      await press()
      for (const id of both()) expect(saysOf(id)).toMatchObject({ stopRequested: true })
      expect(runThere()).toBe(2)
      await theLinkIsLost()
      await theServerIsBack()
      nothingRunsThere()
    })

    it('an answer that comes late, on the same link, still ends both', async () => {
      const answer = deferredRelease()
      made.holdStatusReply(() => answer.promise)
      await press()
      for (const id of both()) expect(saysOf(id)).toMatchObject({ stopRequested: true })
      expect(runThere()).toBe(2)
      answer.release()
      await vi.waitFor(nothingRunsThere)
    })

    it.each(['before', 'after'])(
      'a background task ends while its server is still being asked, Resume %s the answer: nothing starts by itself',
      async (resumed) => {
        const answer = deferredRelease()
        made.holdStatusReply(() => answer.promise)
        await press()
        const { keepsNotice } = made.start.mock.calls[1]![0]
        expect(await keepsNotice!('The pots are watered.')).toBe(true)
        if (resumed === 'before') await command({ kind: 'pause', act: 'resume' })
        answer.release()
        await vi.waitFor(nothingRunsThere)
        await command({ kind: 'pause', act: 'resume' })
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(send).not.toHaveBeenCalled()
        expect(made.world.store.messagesWaitingIn(atRest)).toHaveLength(1)

        await command({ kind: 'startAndSend', sessionId: atRest, text: 'And the lawn?' })
        await vi.waitFor(() =>
          expect(send.mock.calls.join()).toMatch(/The pots are watered\.[^]*And the lawn\?/),
        )
        expect(made.world.store.messagesWaitingIn(atRest)).toEqual([])
      },
    )

    it('one that answers is closed at once, while another is still being asked', async () => {
      const answer = deferredRelease()
      let asked = 0
      made.holdStatusReply(() => (asked++ === 0 ? answer.promise : Promise.resolve()))
      const pressed = press()
      await vi.waitFor(() => expect(runThere()).toBe(1))
      expect(asked).toBe(2)
      answer.release()
      await pressed
      await vi.waitFor(nothingRunsThere)
    })

    it('a server that answers has both closed as ever, with no stop asked first', async () => {
      await press()
      nothingRunsThere()
      for (const id of both()) expect(made.world.store.lastAskToStop(id)).toBeNull()
    })

    it('BroCrew was opened again: says that a stop was asked, and ends both', async () => {
      await theLinkIsLost()
      await quit()
      app = opened()
      await press()
      for (const id of both())
        expect(await shown(id)).toMatchObject({ state: 'disconnected', stopRequested: true })
      expect(runThere()).toBe(2)
      await theServerIsBack()
      nothingRunsThere()
    })

    const openedAgain = async () => {
      await quit()
      app = opened()
      // Its own first question to the server is over once this one is.
      for (const id of both()) await command({ kind: 'look', sessionId: id, checkStatus: true })
    }
    const goesToItsNextProgram = async (words: string) => {
      await vi.waitFor(() => expect(send).toHaveBeenCalled())
      nothingRunsThere()
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(send).toHaveBeenCalledOnce()
      expect(there).not.toContain(send.mock.contexts[0])
      expect(send.mock.calls[0]![0]).toContain(words)
    }

    it.each(['as it ran', 'after it was opened again'])(
      'pressed %s, and BroCrew was quit before the server was back: ends both',
      async (when) => {
        await theLinkIsLost()
        if (when === 'after it was opened again') await openedAgain()
        await press()
        await openedAgain()
        for (const id of both())
          expect(await shown(id)).toMatchObject({ state: 'disconnected', stopRequested: true })
        expect(runThere()).toBe(2)
        await theServerIsBack()
        nothingRunsThere()
        await command({ kind: 'pause', act: 'resume' })
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(send).not.toHaveBeenCalled()
      },
    )

    it('BroCrew was quit while its server was still being asked: ends both the same', async () => {
      made.theLinkGoesSilent()
      const pressed = Promise.resolve(press()).catch(() => {})
      await openedAgain()
      await pressed
      await theServerIsBack()
      nothingRunsThere()
    })

    it('words written after the stop, and then BroCrew was quit: they go to its next program', async () => {
      made.theLinkGoesSilent()
      await press()
      await command({ kind: 'pause', act: 'resume' })
      await command({ kind: 'queueMessage', sessionId: atRest, text: 'Water the plants.' })
      await openedAgain()
      expect(send).not.toHaveBeenCalled()
      await theServerIsBack()
      await goesToItsNextProgram('Water the plants.')
    })

    it.each(['stopTurns', 'endProcesses'])(
      'words that waited before %s, and then BroCrew was quit: they go in once after Resume',
      async (act) => {
        await command({ kind: 'queueMessage', sessionId: inATurn, text: 'Water the plants.' })
        send.mockClear()
        await theLinkIsLost()
        await command({ kind: 'pause', act })
        await openedAgain()
        await theServerIsBack()
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(send).not.toHaveBeenCalled()
        await command({ kind: 'pause', act: 'resume' })
        await vi.waitFor(() => expect(send).toHaveBeenCalled())
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(send).toHaveBeenCalledOnce()
        expect(send.mock.calls[0]![0]).toContain('Water the plants.')
        expect(made.world.store.messagesWaitingIn(inATurn)).toEqual([])
      },
    )

    it('words that reached one after the stop: it is met again and goes on', async () => {
      await theLinkIsLost()
      await press()
      await quit()
      // As an earlier version of BroCrew leaves it, which meets it again and passes them on.
      const { store } = made.world
      const reached = { type: 'user_turn', text: 'Water the plants.' } as const
      store.append(atRest, store.nextOrdinal(atRest), reached, Date.now())
      void there[1]!.send(reached.text)
      await openedAgain()
      expect(await shown(atRest)).not.toHaveProperty('stopRequested')
      await theServerIsBack()
      expect(there.map((one) => one.status() === 'ended')).toEqual([true, false])
    })

    it.each(['send', 'queueMessage'])(
      'words written (%s) while its server is still being asked: they go to its next program',
      async (kind) => {
        const answer = deferredRelease()
        made.holdStatusReply(() => answer.promise)
        await press()
        await command({ kind: 'pause', act: 'resume' })
        await command({ kind, sessionId: atRest, text: 'Water the plants.' })
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(send).not.toHaveBeenCalled()
        answer.release()
        await goesToItsNextProgram('Water the plants.')
      },
    )

    it('Stop now leaves the one at rest alone', async () => {
      await theLinkIsLost()
      await command({ kind: 'pause', act: 'stopTurns' })
      expect(await shown(atRest)).not.toHaveProperty('stopRequested')
      await theServerIsBack()
      expect(runThere()).toBe(2)
    })
  },
)
