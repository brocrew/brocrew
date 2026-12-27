import type { TurnLimit } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  fixtureLedger,
  numberedFixtureHostPaths,
  ObservedProviderLaunches,
  RecordingSink,
  settleFixtureTurns,
  waitFor,
} from './lib/host-fixture'

const MAIL = 'Fictional note about the telescope'
const REFUSED = 'Fictional usage refusal'
const PERSON = 'Find the telescope catalogue'
const NEW_LOGIN_TURN = 'Check the new sign-in before observing routine work'

function control(handle: FakeSessionHandle) {
  // Drive the same start and ending events as the fake's ordinary send.
  const { machine } = handle as unknown as {
    machine: {
      beginTurn(): number | null
      completeTurn(outcome: 'failed', detail: string, limit?: TurnLimit): void
    }
  }
  return machine
}

it.each([
  ['codex', 'agent', 'completion'],
  ['claude', 'app', 'completion'],
  ['codex', 'app', 'sign-in change'],
  ['claude', 'agent', 'sign-in change'],
  ['claude', 'app', 'close then sign-in change'],
  ['claude', 'app', 'idle stop then sign-in change'],
  ['codex', 'person', 'no retry'],
] as const)(
  'handles %s %s mail at a usage refusal with no reset (%s)',
  async (provider, author, release) => {
    const folder = fixtureFolder('held-limit-')
    const db = fixtureDatabase(folder)
    const store = createSessionStore(db)
    const { ledger } = fixtureLedger(() => store)
    const window = new RecordingSink(sinkOwnerId({ id: 940 }))
    const issued = new FakeProviderSessions()
    const handles: FakeSessionHandle[] = []
    let firstMailStarted = false
    const host = new RuntimeHost({
      store,
      ...numberedFixtureHostPaths(() => folder, Date.now),
      ...(release === 'idle stop then sign-in change' ? { idleStopAfterMs: 700 } : {}),
      createRuntime: (provider) =>
        new ObservedProviderLaunches(provider, issued, (_kind, _options, handle) => {
          handles.push(handle)
          const send = handle.send.bind(handle)
          handle.send = async (words, stamp, accepted) => {
            const peerProbe = words.includes(NEW_LOGIN_TURN)
            const firstMail = handle === handles[0] && !firstMailStarted && words.includes(MAIL)
            if (peerProbe || firstMail) {
              if (control(handle).beginTurn() === null)
                throw new Error('Fixture turn did not start')
              accepted?.()
              if (firstMail) firstMailStarted = true
              else control(handle).completeTurn('failed', 'Fictional check stopped')
              return
            }
            return send(words, stamp, accepted)
          }
        }),
    })
    const open = async (profileId?: string): Promise<string> => {
      const { sessionId } = await host.createSession(
        {
          provider,
          profileId,
          connectionId: `${provider}:sign-in`,
          model: `fake-${provider}-a`,
          approvalMode: 'auto',
          cwd: folder,
        },
        window,
      )
      return sessionId
    }
    try {
      const sessionId = await open()
      const recipient = handles[0]!
      if (author === 'agent') {
        const caller = await open('agent-b')
        const label = store.rootOf(sessionId)!.label
        const tool = agentToolsFor(host, caller).tools.find(
          (entry) => entry.name === 'message_agent',
        )!
        const receipt = await tool.call({ agent: label, text: MAIL })
        expect(receipt.structured).toMatchObject({ outcome: 'ok', delivery: 'sent' })
      } else if (author === 'app') {
        expect(await host.queueMessage(sessionId, MAIL, THE_APP_ITSELF)).toMatchObject({
          outcome: 'sent',
        })
      } else {
        await host.send(sessionId, MAIL, window)
      }
      const sentWords = () =>
        ledger(sessionId).flatMap((event) => (event.type === 'user_turn' ? [event.text] : []))
      expect(firstMailStarted).toBe(true)
      control(recipient).completeTurn('failed', REFUSED, { provider, window: 'fictional-usage' })
      await waitFor(
        () => ledger(sessionId).some((event) => event.type === 'turn' && event.state === 'failed'),
        'the provider refusal to be recorded',
      )
      const held = await host.look(sessionId, window, false)
      expect(held.liveness.queued?.map((entry) => entry.text) ?? []).toEqual(
        author === 'person' ? [] : [MAIL],
      )
      // The provider named no end, and the window is told that a limit holds it all the same.
      expect(held.liveness.queued?.map((entry) => entry.holdReason) ?? []).toEqual(
        author === 'person' ? [] : [{ is: 'provider-limit', provider, resetsAt: null }],
      )
      expect(held.liveness).toMatchObject({
        providerBlockStatus: 'current',
        providerBlock: { provider, resetsAt: null },
      })
      expect(sentWords()).toEqual([MAIL])

      if (release === 'no retry') {
        await host.send(sessionId, PERSON, window)
        await waitFor(
          () =>
            ledger(sessionId).some((event) => event.type === 'turn' && event.state === 'completed'),
          'the next turn to complete',
        )
        expect(sentWords()).toEqual([MAIL, PERSON])
      } else if (release === 'completion') {
        await host.send(sessionId, PERSON, window)
        await waitFor(() => sentWords().length === 3, 'the original words after a completed turn')
        expect(sentWords()).toEqual([MAIL, PERSON, MAIL])
      } else {
        if (release === 'close then sign-in change') await host.close(sessionId, window)
        if (
          release === 'idle stop then sign-in change' ||
          release === 'close then sign-in change'
        ) {
          await waitFor(() => recipient.status() === 'ended', 'the refused conversation to stop')
          await settleFixtureTurns(2, 20)
          expect(handles).toHaveLength(1)
          expect(sentWords()).toEqual([MAIL])
        }
        // The adapter detects a moved sign-in via the existing send gate.
        const peer = await open()
        for (const handle of [recipient, handles.at(-1)!]) {
          Object.defineProperty(handle, 'checkSignIn', { value: async () => true })
          // A shared Codex sign-in reaches the lives on the account it names, so both lives name one.
          if (provider === 'codex')
            Object.defineProperty(handle, 'signInTag', {
              value: () => 'native-account:fictional-shared',
            })
        }
        await host.send(peer, NEW_LOGIN_TURN, window)
        await waitFor(
          () => sentWords().length === 2,
          'the original words after the sign-in changed',
        )
        expect(sentWords()).toEqual([MAIL, MAIL])
        expect(
          ledger(peer).some((event) => event.type === 'turn' && event.state === 'failed'),
        ).toBe(true)
        expect(
          ledger(peer).some((event) => event.type === 'turn' && event.state === 'completed'),
        ).toBe(false)
        expect(ledger(sessionId).some((event) => event.type === 'reopened')).toBe(true)
      }
    } finally {
      await closeHostFixture(host, db, folder)
    }
  },
)
