import { describe, expect, it } from 'vitest'
import { createdSession } from './lib/created-session'
import { recordFacets, standingOf } from '../src/renderer/src/lib/agent-state'
import { createSessionRecord } from '../src/renderer/src/lib/session-record'
import { applyEvent } from '../src/renderer/src/lib/transcript'
import {
  facetsOfConversation,
  hasWorkRunning,
  isWorking,
} from '../src/renderer/src/lib/who-is-idle'
import type { CreatedSession } from '../src/shared/runtime-ipc'
import { ownWaitSaid, type ListedConversation } from '../src/renderer/src/lib/conversation-list'
import { theirConversations } from '../src/renderer/src/lib/team-roster'
import type { AgentState } from '../src/shared/agent-state-contracts'
import type { HeldWork } from '../src/shared/task-contracts'

/**
 * One agent in one state reads the same in every list. Each state is put through the team list,
 * the holder's own wait line and the Connections "working" count, with and without a wait on
 * purpose and with and without stalled or answered work held.
 */

const STATES: readonly AgentState[] = [
  { is: 'idle' },
  { is: 'needs-you' },
  { is: 'active' },
  { is: 'waiting-on-an-answer', from: 'Noor' },
  { is: 'owes-an-answer', to: ['Noor'] },
  { is: 'in-the-background', what: null },
  { is: 'scheduled', dueAt: null },
  { is: 'waiting-on-a-worker', on: ['Noor'] },
]

const ON_PURPOSE = {
  label: 'W1.2',
  status: 'Until the review lands.',
  on: { kind: 'person' },
} as const

interface Held {
  waiting?: boolean
  work?: HeldWork
}

const listed = (state: AgentState, held?: Held): ListedConversation =>
  ({
    sessionId: 'sess_a',
    provider: 'claude',
    label: 'Ada',
    identity: 'ada',
    place: null,
    state,
    named: null,
    inAnotherWindow: false,
    updatedAt: 1,
    ...(held?.waiting === true ? { waitingOnPurpose: ON_PURPOSE } : {}),
    ...(held?.work === undefined ? {} : { work: held.work }),
  }) as ListedConversation

const readOf = (row: ListedConversation) => {
  const team = theirConversations([row], 'ada', new Set())?.[0]
  return {
    team: { word: team?.word, detail: team?.detail, standing: team?.standing },
    own: ownWaitSaid(row)?.word ?? null,
    working: isWorking(row.state),
  }
}
const every = (held?: Held) =>
  Object.fromEntries(STATES.map((state) => [state.is, readOf(listed(state, held))]))

const SAME_FOR_EVERY_OTHER_STATE = {
  active: {
    own: null,
    team: { detail: undefined, standing: 'working', word: 'active' },
    working: true,
  },
  'in-the-background': {
    own: null,
    team: { detail: undefined, standing: 'background', word: 'running in the background' },
    working: false,
  },
  'needs-you': {
    own: null,
    team: { detail: undefined, standing: 'waiting', word: 'needs you' },
    working: false,
  },
  'owes-an-answer': {
    own: null,
    team: { detail: undefined, standing: 'owes', word: 'owes an answer to Noor' },
    working: false,
  },
  scheduled: {
    own: null,
    team: { detail: undefined, standing: 'scheduled', word: 'scheduled' },
    working: false,
  },
  'waiting-on-a-worker': {
    own: null,
    team: { detail: undefined, standing: 'elsewhere', word: 'waiting on Noor' },
    working: false,
  },
  'waiting-on-an-answer': {
    own: null,
    team: { detail: undefined, standing: 'elsewhere', word: 'waiting on an answer from Noor' },
    working: false,
  },
} as const

const IDLE = {
  own: null,
  team: { detail: undefined, standing: 'idle', word: 'idle' },
  working: false,
}

describe('what each list says of an agent in each state', () => {
  it('holding nothing: idle is idle, and a background job is not working', () => {
    expect(every()).toEqual({ idle: IDLE, ...SAME_FOR_EVERY_OTHER_STATE })
  })

  it('a wait on purpose is said only by an idle agent', () => {
    expect(every({ waiting: true })).toEqual({
      idle: {
        own: 'waiting on you',
        team: {
          detail: 'waiting on you: Until the review lands.',
          standing: 'idle',
          word: 'waiting on you',
        },
        working: false,
      },
      ...SAME_FOR_EVERY_OTHER_STATE,
    })
  })

  it('stalled work is its own word for an idle agent, in every list, and changes no other state', () => {
    expect(every({ work: { state: 'stalled' } })).toEqual({
      idle: {
        own: null,
        team: { detail: undefined, standing: 'stalled', word: 'not being worked on' },
        working: false,
      },
      ...SAME_FOR_EVERY_OTHER_STATE,
    })
  })

  it('answered work is its own word for an idle agent, with what it said', () => {
    expect(every({ work: { state: 'answered', outcome: null } }).idle).toEqual({
      own: null,
      team: { detail: undefined, standing: 'answered', word: 'answered' },
      working: false,
    })
  })

  it('held work is said before a wait on purpose, as it is on the conversation open here', () => {
    expect(every({ waiting: true, work: { state: 'stalled' } }).idle).toEqual({
      own: null,
      team: { detail: undefined, standing: 'stalled', word: 'not being worked on' },
      working: false,
    })
  })
})

/** A conversation open in this window, whose host state has arrived, as its rail row reads it. */
const openRecord = (state: AgentState) => {
  const record = createSessionRecord('sess_a')
  record.meta = createdSession({
    sessionId: 'sess_a',
    cwd: '/work',
    ref: { provider: 'claude', sessionId: 'th_a', cwd: '/work', rotation: 0 },
    liveness: { state: 'live', since: 1 },
  }) as CreatedSession
  record.phase = 'open'
  applyEvent(record.control, { type: 'status', state: 'idle' }, 1)
  record.agentState = state
  return record
}

describe('the conversation open here and the listed row read the same', () => {
  const HELD: readonly (HeldWork | undefined)[] = [
    undefined,
    { state: 'stalled' },
    { state: 'answered', outcome: null },
  ]
  for (const state of STATES) {
    for (const work of HELD) {
      it(`${state.is} holding ${work?.state ?? 'nothing'}`, () => {
        const open = recordFacets(openRecord(state), undefined, work)
        const row = facetsOfConversation({ state, ...(work === undefined ? {} : { work }) })
        expect(standingOf(row)).toBe(standingOf(open))
      })
    }
  }
})

describe('which states have work running', () => {
  it('a turn that also needs a person counts as working, with the avatar’s question mark kept', () => {
    const state: AgentState = { is: 'needs-you', working: true }
    const avatar = facetsOfConversation({ state })
    expect(avatar).toMatchObject({ doing: 'working', waiting: 'waiting-on-a-person' })
    expect(isWorking(state)).toBe(true)
    expect(hasWorkRunning(state)).toBe(true)
    expect(isWorking({ is: 'needs-you' })).toBe(false)
    expect(hasWorkRunning({ is: 'needs-you' })).toBe(false)
    expect(isWorking({ is: 'in-the-background', what: null })).toBe(false)
    expect(hasWorkRunning({ is: 'in-the-background', what: null })).toBe(true)
  })

  it('a turn or a background job does; nothing else does', () => {
    expect(Object.fromEntries(STATES.map((state) => [state.is, hasWorkRunning(state)]))).toEqual({
      idle: false,
      'needs-you': false,
      active: true,
      'waiting-on-an-answer': false,
      'owes-an-answer': false,
      'in-the-background': true,
      scheduled: false,
      'waiting-on-a-worker': false,
    })
  })
})
