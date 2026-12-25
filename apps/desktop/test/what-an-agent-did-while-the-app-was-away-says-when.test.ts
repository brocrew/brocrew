import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { create, fixture, giveThePlants } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * An agent on a server works on while the app is closed or its link is lost. What it did then keeps
 * the time it happened, not the time the app came back, and what follows from it is as before.
 */

const EVENING = Date.parse('2027-01-10T22:00:00Z')
const MINUTE = 60_000

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const aTick = () => new Promise<void>((resolve) => setImmediate(resolve))

describe.each(['codex', 'claude'] as const)('work that went on without the app: %s', (provider) => {
  async function overnight(
    run: (on: {
      f: ReturnType<typeof fixture>
      app: () => RuntimeHost
      /** Another conversation, on the server unless it is this computer's. */
      another: (here?: 'on this computer') => Promise<string>
      /** Sets a conversation to work, and gives what its program on the server is reached by. */
      atWork: (id: string) => Promise<FakeSessionHandle>
      leave: (how: 'the app was closed' | 'its link was lost') => Promise<void>
      /** Passes the time once the server has heard what its agent did before. */
      later: (minutes: number) => Promise<void>
      comeBack: (id: string) => Promise<void>
    }) => Promise<void>,
  ): Promise<void> {
    vi.useFakeTimers({ toFake: ['Date', 'performance'], now: EVENING })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fixture('normal', [], undefined, provider)
    let app = f.host()
    let sink = new RecordingSink('webContents:1')
    let closed = false
    try {
      await run({
        f,
        app: () => app,
        another: (here) =>
          create(app, sink, here ? `${provider}:sign-in` : f.connection.id, {}, provider),
        atWork: async (id) => {
          const handle = (await f.start.mock.results.at(-1)!.value) as FakeSessionHandle
          handle.holdNextTurn()
          const text = 'Work tonight.'
          await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text })
          await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
          return handle
        },
        leave: async (how) => {
          closed = how === 'the app was closed'
          if (closed) {
            await app.recordOpenForQuit()
            await app.closeAll()
          }
          f.close()
          if (!closed)
            await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
          await aTick()
        },
        later: async (minutes) => {
          await aTick()
          vi.advanceTimersByTime(minutes * MINUTE)
        },
        comeBack: async (id) => {
          await aTick()
          f.nextLink()
          if (closed) {
            app = f.host()
            sink = new RecordingSink('webContents:2')
            closed = false
          }
          await vi.waitFor(async () => {
            const { liveness } = await app.checkServerStatus(id, sink)
            expect(liveness.state).not.toBe('disconnected')
          })
        },
      })
    } finally {
      if (!closed) {
        await app.recordOpenForQuit()
        await app.closeAll()
      }
      f.close()
      await f.world.cleanUp()
    }
  }

  /** Its turn ends on a usage limit, as an adapter tells it; gives when that resets. */
  function endsOnALimit(handle: FakeSessionHandle): number {
    const limit = { provider, window: 'five_hour', resetsAt: Date.now() + 600 * MINUTE }
    // A limit in the record is known by these words.
    const message = `${provider} is rate-limited (five_hour)`
    const providerLimit = { ...limit, standing: 'stopped', usedPercent: null } as const
    handle['push']({ type: 'error', message, fatal: false, providerLimit })
    handle['machine'].completeTurn('failed', undefined, limit)
    return limit.resetsAt
  }

  it.each(['the app was closed', 'its link was lost'] as const)(
    'says when it happened after %s',
    async (how) =>
      overnight(async ({ f, another, atWork, leave, later, comeBack }) => {
        const id = await another()
        const handle = await atWork(id)
        await leave(how)
        await later(30)
        handle['push']({
          type: 'tool_call',
          id: 'night',
          name: 'Bash',
          summary: 'a fictional step',
        })
        await later(20)
        handle['push']({ type: 'tool_result', id: 'night', ok: true, summary: 'through' })
        await later(10)
        handle['push']({ type: 'assistant_message', text: 'All done.', messageId: 'last' })
        handle['machine'].completeTurn('completed')
        await later(9 * 60)
        await comeBack(id)

        /** Minutes since the evening. */
        const minute = (at: number | null | undefined) =>
          at === null || at === undefined ? at : Math.round((at - EVENING) / MINUTE)
        const rows = f.world.store.events(id)
        const night = rows.filter(({ event }) =>
          ['tool_call', 'tool_result', 'assistant_message', 'turn'].includes(event.type),
        )
        expect(night.map(({ event, at }) => [event.type, minute(at)])).toEqual([
          ['tool_call', 30],
          ['tool_result', 50],
          ['assistant_message', 60],
          ['turn', 60],
        ])
        // What the app itself notes at the end of a turn stands at its end too.
        expect(minute(rows.at(-1)?.at)).toBe(60)
        // The turn took an hour, and the conversation was last at work when it ended.
        expect(minute(f.world.store.lastEndedTurn(id)?.endedAt)).toBe(60)
        expect(minute(f.world.store.recordedOne(id)?.updatedAt)).toBe(60)
        expect(rows.every(({ at }) => at <= Date.now())).toBe(true)
      }),
  )

  it.each(['an interruption', 'a usage limit'] as const)(
    'its closed giver is started and told of %s that came while the app was closed',
    async (what) =>
      overnight(async ({ f, app, another, leave, later, comeBack }) => {
        const giver = await another('on this computer')
        const worker = await another()
        const handle = (await f.start.mock.results.at(-1)!.value) as FakeSessionHandle
        handle.holdNextTurn()
        await giveThePlants(app(), giver, worker)
        await vi.waitFor(() => expect(handle.status()).toBe('working'))
        await leave('the app was closed')
        await later(60)
        if (what === 'an interruption') handle['machine'].completeTurn('interrupted')
        else endsOnALimit(handle)
        // Nothing is started before a limit resets, so the app comes back after that.
        await later(11 * 60)
        await comeBack(worker)
        const told = () =>
          f.world.store
            .events(giver)
            .filter(({ event }) => event.type === 'user_turn' && event.text.includes('Plants'))
        await vi.waitFor(() => expect(told()).toHaveLength(1))
      }),
  )

  it('waits for the reset of a limit reached while the app was closed', async () =>
    overnight(async ({ app, another, atWork, leave, later, comeBack }) => {
      const id = await another()
      const handle = await atWork(id)
      await leave('the app was closed')
      await later(60)
      const resetsAt = endsOnALimit(handle)
      await later(60)
      await comeBack(id)
      expect(app()['limitHold'].theResetItWaitsFor(provider)).toBe(resetsAt)
    }))

  it('has the question it asked meanwhile open', async () =>
    overnight(async ({ app, another, atWork, leave, later, comeBack }) => {
      const id = await another()
      const handle = await atWork(id)
      await leave('the app was closed')
      await later(60)
      void handle.simulatePermission('one', {
        action: 'Fictional command',
        detail: 'touch fictional.txt',
        availableDecisions: ['allow', 'deny', 'cancel'],
      })
      await later(60)
      await comeBack(id)
      const session = app()['slots'].get(id)!.session!
      expect(session.openCards.has('one')).toBe(true)
      expect(app()['resuming'].aCardIsOpenIn(session)).toBe(true)
    }))
})
