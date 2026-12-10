import { waitFor } from './lib/f093-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TURN_REFUSED, type StartOptions, type TurnProvenance } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/giver-notice-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { GO_AHEAD_MESSAGE } from '../src/renderer/src/lib/plan-mode'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'
import { latch } from './helpers/held-operation'
import { RecordingSink, neutralHostDeps } from './lib/host-fixture'
import { everyHoldEndedOnce } from './helpers/every-hold-ended-once'

/**
 * ## §6 · the plan go-ahead — a lost race is held as BroBot's words
 *
 * ⚑ **On the Fake Codex adapter, because the go-ahead is a Codex door**: Claude refuses
 * `setPlanMode(false)` before anything is sent (`662`). The Fake refuses an overlapping send with
 * the same typed `TurnInProgress` the real adapters raise.
 */
describe('670 §6 · the plan go-ahead tells its two cases apart', () => {
  let userData: string
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let planGate: { promise: Promise<void>; open: () => void } | null
  let planReached: { promise: Promise<void>; open: () => void }
  let parkedPlans: (() => void)[]
  let failTheGoAhead: boolean
  let received: string[]
  let window: RecordingSink

  class Recording extends FakeRuntime {
    constructor(provider: Provider) {
      super(provider, { sessions: new FakeProviderSessions() })
    }
    override async start(options: StartOptions): Promise<FakeSessionHandle> {
      const handle = await super.start(options)
      handles.push(handle)
      return new Proxy(handle, {
        get(target, prop) {
          if (prop === 'setPlanMode') {
            return async (on: boolean): Promise<void> => {
              if (!on && planGate !== null) {
                const gate = planGate
                planGate = null
                parkedPlans.push(gate.open)
                planReached.open()
                await gate.promise
              }
              return target.setPlanMode(on)
            }
          }
          if (prop === 'send') {
            return (text: string, origin?: TurnProvenance): Promise<void> => {
              // The message, without the block this app adds at its end.
              const said = withoutWhatThisAppAdds(text)
              received.push(said)
              if (failTheGoAhead && said === GO_AHEAD_MESSAGE) {
                return Promise.reject(new Error(TURN_REFUSED))
              }
              return target.send(text, origin)
            }
          }
          const value = Reflect.get(target, prop) as unknown
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value
        },
      })
    }
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-670-go-ahead-'))
    handles = []
    planGate = null
    parkedPlans = []
    planReached = latch()
    failTheGoAhead = false
    received = []
    let counter = 0
    host = new RuntimeHost({
      store: NULL_SESSION_STORE,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new Recording(provider),
      prepareProviderHome: (provider: Provider) => {
        const home = join(userData, 'provider-homes', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${String(++counter)}`,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: 'CODEX_HOME',
        model: 'm',
        authNote: null,
        files: [],
      }),
    })
    window = new RecordingSink(sinkOwnerId({ id: 1 }))
  })

  afterEach(async () => {
    for (const open of parkedPlans) open()
    await host.closeAll()
    rmSync(userData, { recursive: true, force: true })
  })

  const eventsOf = (): TranscriptEvent[] => window.messages.map((message) => message.event)
  const cardsOf = (): string[] =>
    eventsOf()
      .filter((event) => event.type === 'permission_request')
      .map((event) => (event.type === 'permission_request' ? event.id : ''))
  const answerEveryCard = async (sessionId: string): Promise<void> => {
    for (const id of cardsOf()) {
      await host.respondPermission(sessionId, id, { outcome: 'allow' }, window).catch(() => {})
    }
  }

  /** A Codex conversation that has planned, and is idle with the plan in front of the person. */
  const aPlanWaitingForItsGoAhead = async (): Promise<{
    sessionId: string
    handle: FakeSessionHandle
  }> => {
    const { sessionId } = await host.createSession(
      { provider: 'codex', planMode: true, approvalMode: 'ask' },
      window,
    )
    const handle = handles.at(-1)
    if (handle === undefined) throw new Error('no handle was issued')
    await host.send(sessionId, 'plan it', window)
    await waitFor(() => cardsOf().length === 1, 'the planning turn to park on its card')
    await answerEveryCard(sessionId)
    await waitFor(() => handle.status() === 'idle', 'the planning turn to end')
    return { sessionId, handle }
  }

  it('🔴 a lost race: the go-ahead is HELD, and flushes as BroBot’s words — no frame, no stamp, `app_authored`', async () => {
    const { sessionId, handle } = await aPlanWaitingForItsGoAhead()
    const gate = latch()
    planGate = gate
    const going = host.endPlanMode(sessionId, window, GO_AHEAD_MESSAGE)
    await planReached.promise
    // ⚑ BroBot delivers something into the gap between the release and the go-ahead, and wins.
    await host.queueMessage(sessionId, 'a child replied', THE_APP_ITSELF, [], 'notice')
    await waitFor(() => handle.status() !== 'idle', 'the notice’s turn to open')
    gate.open()
    // 🔴 **Resolved, and the release is not reported as a failure.**
    await expect(going).resolves.toBeUndefined()
    const queued = eventsOf().filter(
      (event) => event.type === 'message_queued' && event.text === GO_AHEAD_MESSAGE,
    )
    expect(queued).toHaveLength(1)
    // ⚑ Tried once at the adapter and refused, and no `user_turn` for it yet.
    expect(received.filter((text) => text === GO_AHEAD_MESSAGE)).toHaveLength(1)
    await answerEveryCard(sessionId)
    await waitFor(
      () => received.filter((text) => text === GO_AHEAD_MESSAGE).length === 2,
      'the go-ahead to flush',
    )
    // ⛔ **Byte for byte what the direct go-ahead sends**: no frame in front of it.
    expect(received.at(-1)).toBe(GO_AHEAD_MESSAGE)
    // ⛔ **No stamp** — the seam gets `undefined`, as the direct go-ahead's does.
    expect(handle.origins.at(-1)).toBeUndefined()
    await waitFor(
      () =>
        eventsOf().some((event) => event.type === 'user_turn' && event.text === GO_AHEAD_MESSAGE),
      'the go-ahead’s turn to be recorded',
    )
    const turn = eventsOf().find(
      (event) => event.type === 'user_turn' && event.text === GO_AHEAD_MESSAGE,
    )
    // The go-ahead's row carries its authorship and the footer snapshot. Strip footer text below.
    expect(
      turn?.type === 'user_turn'
        ? { ...turn, sent: withoutWhatThisAppAdds(turn.sent ?? '') }
        : turn,
    ).toStrictEqual({
      type: 'user_turn',
      text: GO_AHEAD_MESSAGE,
      attribution: 'app_authored',
      sent: GO_AHEAD_MESSAGE,
      promptUpdates: {
        'memory:claude:': 'seen',
        'memory:codex:': 'seen',
        'memory:opencode:': 'seen',
        'memory-nudge': 'checked',
      },
    })
    await answerEveryCard(sessionId)
    await waitFor(() => handle.status() === 'idle', 'the go-ahead’s turn to end')
    everyHoldEndedOnce(eventsOf())
  })

  it('⚑ control: a failure that is not a race still says the go-ahead was not sent, and holds nothing', async () => {
    const { sessionId } = await aPlanWaitingForItsGoAhead()
    failTheGoAhead = true
    await expect(host.endPlanMode(sessionId, window, GO_AHEAD_MESSAGE)).rejects.toThrow(
      /the plan was released but the go-ahead was not sent/,
    )
    expect(
      eventsOf().filter(
        (event) => event.type === 'message_queued' && event.text === GO_AHEAD_MESSAGE,
      ),
    ).toHaveLength(0)
  })
})
