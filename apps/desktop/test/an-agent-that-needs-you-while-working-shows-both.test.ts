import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  ObservedProviderLaunches,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { AgentToolset, StartOptions } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'
import { answerOn } from './helpers/call-tool'
import {
  agentStateOf,
  NOTHING_IN_THE_BACKGROUND,
  NOTHING_SCHEDULED,
} from '../src/shared/agent-state'
import type { AgentState, AgentStateFacts } from '../src/shared/agent-state-contracts'
import { facetsOfState, needsMarkOf, recordFacets } from '../src/renderer/src/lib/agent-state'
import { facetsOfConversation } from '../src/renderer/src/lib/who-is-idle'
import { createSessionRecord } from '../src/renderer/src/lib/session-record'
import { applyEvent } from '../src/renderer/src/lib/transcript'

/**
 * An agent that needs the person while a turn is still running shows both on its avatar: the
 * question mark, and the face it would wear without the question (working, thinking or a tool).
 * Plain needs-you, plain working and a permission wait with no turn running are unchanged.
 */

const facts = (over: Partial<AgentStateFacts>): AgentStateFacts => ({
  needsYou: false,
  active: false,
  waitingOnTheAnswerOf: null,
  owesAnAnswerTo: [],
  background: NOTHING_IN_THE_BACKGROUND,
  scheduled: NOTHING_SCHEDULED,
  waitingOnTheWorkOf: [],
  ...over,
})

describe('the host’s one state', () => {
  it('🔴 needs you with a turn running says it is working too', () => {
    expect(agentStateOf(facts({ needsYou: true, active: true }), 0)).toEqual({
      is: 'needs-you',
      working: true,
    })
  })

  it('needs you with nothing running, and working alone, are unchanged', () => {
    expect(agentStateOf(facts({ needsYou: true }), 0)).toEqual({ is: 'needs-you' })
    expect(agentStateOf(facts({ active: true }), 0)).toEqual({ is: 'active' })
  })

  it('a turn parked on a person’s card is not working: the still face with the question mark', () => {
    expect(
      agentStateOf(facts({ needsYou: true, active: true, parkedOnACard: true }), 0),
    ).toEqual({ is: 'needs-you' })
  })
})

/** A conversation open in this window whose turn runs, doing `phase`, under the host's `state`. */
const openRecord = (state: AgentState | null, phase?: 'thinking' | 'tool') => {
  const record = createSessionRecord('sess_a')
  record.phase = 'open'
  applyEvent(record.control, { type: 'status', state: 'working' }, 1)
  if (phase) applyEvent(record.control, { type: 'activity', phase }, 2)
  record.agentState = state
  return record
}

describe('the avatar’s face and question mark', () => {
  const needsYouWorking: AgentState = { is: 'needs-you', working: true }

  it('🔴 the list (the phone and every listed row) shows the working face and the question mark', () => {
    const shown = facetsOfState(needsYouWorking)
    expect(shown.doing).toBe('working')
    expect(needsMarkOf(shown)).toBe('question')
    const listed = facetsOfConversation({ state: needsYouWorking })
    expect(listed.doing).toBe('working')
    expect(needsMarkOf(listed)).toBe('question')
  })

  for (const phase of ['thinking', 'tool'] as const) {
    it(`🔴 an open conversation shows its ${phase} face and the question mark (rail, panel)`, () => {
      const shown = recordFacets(openRecord(needsYouWorking, phase))
      expect(shown.doing).toBe(phase)
      expect(needsMarkOf(shown)).toBe('question')
    })
  }

  it('🔴 with no state published yet, the list’s state fills in as before and shows both', () => {
    const shown = recordFacets(openRecord(null, 'thinking'), undefined, undefined, undefined, {
      is: 'needs-you',
      working: true,
    })
    expect(shown.doing).toBe('thinking')
    expect(needsMarkOf(shown)).toBe('question')
  })

  it('plain needs-you keeps the still face with the question mark, whatever the window last saw', () => {
    expect(facetsOfState({ is: 'needs-you' }).doing).toBe('idle')
    const shown = recordFacets(openRecord({ is: 'needs-you' }, 'tool'))
    expect(shown.doing).toBe('idle')
    expect(needsMarkOf(shown)).toBe('question')
  })

  it('plain working keeps its face and wears no question mark', () => {
    const shown = recordFacets(openRecord({ is: 'active' }, 'thinking'))
    expect(shown.doing).toBe('thinking')
    expect(needsMarkOf(shown)).toBeNull()
  })
})

describe('through the host: an agent asks the person and keeps working', () => {
  let db: AppDatabase
  let host: RuntimeHost
  let userData: string
  let root: string
  let clock: number
  let window: RecordingSink
  let launched: { handle: FakeSessionHandle; tools: AgentToolset | undefined }[]

  beforeEach(() => {
    userData = fixtureFolder('brobot2-both-')
    root = fixtureFolder('brobot2-both-root-')
    db = fixtureDatabase(userData)
    clock = 6_000_000
    launched = []
    const sessions = new FakeProviderSessions()
    host = new RuntimeHost({
      store: createSessionStore(db, () => clock++),
      ...numberedFixtureHostPaths(
        () => userData,
        () => clock++,
      ),
      createRuntime: (provider: Provider) =>
        new ObservedProviderLaunches(provider, sessions, (_kind, options, handle) =>
          launched.push({ handle, tools: (options as StartOptions).agentTools }),
        ),
    })
    window = new RecordingSink('webContents:1')
  })

  afterEach(() => closeHostFixture(host, db, userData, root))

  const stateOf = (id: string) => host.agentCard(id, THE_APP_ITSELF, id)?.state

  it('🔴 reads needs-you and working while the turn runs, and plain needs-you once it ends', async () => {
    const { sessionId: id } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )
    const { handle, tools } = launched.at(-1)!
    handle.holdNextTurn()
    await host.queueMessage(id, 'book the offsite', window)
    expect(stateOf(id)).toEqual({ is: 'active' })

    const asked = await answerOn(tools!, 'ask_question', {
      question: 'Which weekend suits you?',
      who_answers: 'a-person',
    })
    expect(asked.text).toContain('recorded')
    await waitFor(() => stateOf(id)?.is === 'needs-you', 'the question to reach the state')
    expect(stateOf(id)).toEqual({ is: 'needs-you', working: true })

    await handle.interrupt()
    await waitFor(() => handle.status() === 'idle', 'the turn to end')
    await waitFor(() => !(stateOf(id) as { working?: true }).working, 'the turn to leave the state')
    expect(stateOf(id)).toEqual({ is: 'needs-you' })
  })
})
