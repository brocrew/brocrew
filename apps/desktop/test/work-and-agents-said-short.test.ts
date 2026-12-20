import { describe, expect, it } from 'vitest'
import { agentStateWords } from '../src/shared/agent-state'
import type { AgentState } from '../src/shared/agent-state-contracts'
import {
  theAgentCalled,
  theConversationCalled,
  theWorkThatNamesItSaid,
  theWorkThatNamesItSaidWithoutItsLabel,
} from '../src/shared/piece-called'
import {
  conversationRowView,
  listedConversationRow,
} from '../src/renderer/src/lib/conversation-row-view'

const ADA = theConversationCalled('Ada', {
  label: 'W3.5',
  title: 'Final pass on the gallery captions',
})
const QUINN = theConversationCalled('Quinn', { label: 'W3.6', title: 'Resize the pictures' })

describe('a work said without its label', () => {
  it('keeps the title and what follows it, and says the fallback for an untitled work', () => {
    const work = { label: 'W3', title: 'Build the menu page' }
    expect(theWorkThatNamesItSaidWithoutItsLabel(work, 'Worker')).toBe('Build the menu page')
    expect(theWorkThatNamesItSaidWithoutItsLabel({ ...work, more: 2 }, 'Worker')).toBe(
      'Build the menu page (and 2 more)',
    )
    expect(theWorkThatNamesItSaidWithoutItsLabel({ ...work, ended: 'answered' }, 'Worker')).toBe(
      'Build the menu page (answered)',
    )
    expect(theWorkThatNamesItSaidWithoutItsLabel({ label: 'W3', title: null }, 'W3')).toBe('W3')
    expect(theWorkThatNamesItSaid(work)).toBe('W3 · Build the menu page')
  })
})

describe('an agent called by its work, then by its name alone', () => {
  it('cuts the piece off the name and leaves a name that holds no piece', () => {
    expect(ADA).toBe('Ada (the owner of W3.5 · Final pass on the gallery captions)')
    expect(theAgentCalled(ADA)).toBe('Ada')
    expect(theAgentCalled(theConversationCalled('Ali', null))).toBe('Ali')
    expect(theAgentCalled('Ada (the owner of W1.2 · Fix the (old) page)')).toBe('Ada')
  })

  it('says every state that names an agent with the name alone, and by default as before', () => {
    const states: [AgentState, string, string][] = [
      [
        { is: 'waiting-on-an-answer', from: ADA },
        `waiting on an answer from ${ADA}`,
        'waiting on an answer from Ada',
      ],
      [
        { is: 'owes-an-answer', to: [ADA, QUINN] },
        `owes an answer to ${ADA} +1`,
        'owes an answer to Ada +1',
      ],
      [{ is: 'waiting-on-a-worker', on: [ADA] }, `waiting on ${ADA}`, 'waiting on Ada'],
      [
        { is: 'waiting-on-a-worker', on: [ADA, QUINN] },
        `waiting on ${ADA} +1`,
        'waiting on Ada +1',
      ],
    ]
    for (const [state, whole, short] of states) {
      expect(agentStateWords(state)).toBe(whole)
      expect(agentStateWords(state, theAgentCalled)).toBe(short)
    }
    const stopped: AgentState = {
      is: 'waiting-on-a-worker',
      on: [ADA],
      stopped: [{ label: 'W3.5', holder: ADA, at: Date.UTC(2026, 11, 13, 14, 2) }],
    }
    expect(agentStateWords(stopped)).toMatch(/^W3\.5 with Ada \(the owner of .*\): stopped at .+$/)
    expect(agentStateWords(stopped, theAgentCalled)).toMatch(/^W3\.5 with Ada: stopped at .+$/)
  })
})

const host = (sessionId: string, state: AgentState, number: number, titled: boolean) => ({
  sessionId,
  label: 'Worker',
  identity: 'worker',
  provider: 'claude',
  state,
  named: titled ? { label: 'W3', title: 'Build the menu page' } : null,
  place: null,
  inAnotherWindow: false,
  updatedAt: 0,
  worker: { identity: 'worker', giver: 'parent', number, bornAs: 'worker' },
})
const waiting: AgentState = { is: 'waiting-on-a-worker', on: [ADA] }
const context = {
  identity: undefined,
  agents: null,
  minute: 0,
  workByHolder: new Map(),
  providerLabel: (provider: string) => provider,
}

describe('a worker row, and the short words the agent row says', () => {
  const named = listedConversationRow(host('named', waiting, 1, true), null, null)

  it('draws the worker under its work, and the agent row says the state in short words', () => {
    const mac = conversationRowView(named, context)
    expect(mac.head).toBe('worker')
    expect(mac.title).toBe('Worker · W3')
    expect(mac.topWord).toBe(`waiting on ${ADA}`)
    const agent = conversationRowView(named, { ...context, form: 'agent' })
    expect(agent.title).toBe('Worker')
    expect(agent.status).toEqual({ word: 'waiting on Ada', whole: `waiting on ${ADA}` })
  })

  it('adds nothing to a row whose words are already short', () => {
    const active = listedConversationRow(host('active', { is: 'active' }, 1, true), null, null)
    expect(active.shortWord).toBeUndefined()
  })
})
