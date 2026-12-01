import type { TurnLimit } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { RuntimeHost, THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  fixtureLedger,
  numberedFixtureHostPaths,
  ObservedProviderLaunches,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'

const MAIL = 'Fictional note about the telescope'
const REFUSED = 'Fictional usage refusal'
const PERSON = 'Find the telescope catalogue'

function control(handle: FakeSessionHandle) {
  // Drive the same start and ending events as the fake's ordinary send.
  const { machine } = handle as unknown as {
    machine: {
      beginTurn(): number | null
      completeTurn(outcome: 'failed', detail: string, limit: TurnLimit): void
    }
  }
  return machine
}

it.each([
  ['codex', 'agent'],
  ['claude', 'app'],
] as const)(
  'holds a %s usage refusal for %s mail until another turn completes',
  async (provider, author) => {
    const folder = fixtureFolder('held-limit-')
    const db = fixtureDatabase(folder)
    const store = createSessionStore(db)
    const { ledger } = fixtureLedger(() => store)
    const window = new RecordingSink(sinkOwnerId({ id: 940 }))
    const issued = new FakeProviderSessions()
    const handles: FakeSessionHandle[] = []
    let mailAttempts = 0
    const host = new RuntimeHost({
      store,
      ...numberedFixtureHostPaths(() => folder, Date.now),
      createRuntime: (provider) =>
        new ObservedProviderLaunches(provider, issued, (_kind, _options, handle) => {
          handles.push(handle)
          const send = handle.send.bind(handle)
          handle.send = async (words, stamp, accepted) => {
            if (words.includes(MAIL) && ++mailAttempts === 1) {
              if (control(handle).beginTurn() === null)
                throw new Error('Fixture turn did not start')
              accepted?.()
              return
            }
            return send(words, stamp, accepted)
          }
        }),
    })
    try {
      const { sessionId } = await host.createSession(
        { provider, approvalMode: 'auto', cwd: folder },
        window,
      )
      const recipient = handles[0]!
      if (author === 'agent') {
        const { sessionId: caller } = await host.createSession(
          { provider, profileId: 'agent-b', approvalMode: 'auto', cwd: folder },
          window,
        )
        const label = store.rootOf(sessionId)!.label
        const tool = agentToolsFor(host, caller).tools.find(
          (entry) => entry.name === 'message_agent',
        )!
        const receipt = await tool.call({ agent: label, text: MAIL })
        expect(receipt.structured).toMatchObject({ outcome: 'ok', delivery: 'sent' })
      } else {
        expect(await host.queueMessage(sessionId, MAIL, THE_APP_ITSELF)).toMatchObject({
          outcome: 'sent',
        })
      }
      expect(mailAttempts).toBe(1)
      control(recipient).completeTurn('failed', REFUSED, { provider, window: 'fictional-usage' })
      await waitFor(
        () => ledger(sessionId).some((event) => event.type === 'turn' && event.state === 'failed'),
        'the provider refusal to be recorded',
      )
      const held = await host.look(sessionId, window, false)
      expect(held.liveness.queued?.map((entry) => entry.text) ?? []).toEqual([MAIL])
      expect(mailAttempts).toBe(1)

      await host.send(sessionId, PERSON, window)
      await waitFor(() => mailAttempts === 2, 'the original words to go after the completed turn')
      expect(
        ledger(sessionId).some((event) => event.type === 'user_turn' && event.text === PERSON),
      ).toBe(true)
    } finally {
      await closeHostFixture(host, db, folder)
    }
  },
)
