import { describe, expect, it } from 'vitest'
import type { AgentState } from '../src/shared/agent-state-contracts'
import {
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
  providerLabel: (provider: string) => provider,
}

describe('a worker row', () => {
  const named = listedConversationRow(host('named', waiting, 1, true), null, null)

  it('draws the worker under its work', () => {
    const mac = conversationRowView(named, context)
    expect(mac.head).toBe('worker')
    expect(mac.title).toBe('Worker · W3')
    expect(mac.topWord).toBe(`waiting on ${ADA}`)
  })
})
