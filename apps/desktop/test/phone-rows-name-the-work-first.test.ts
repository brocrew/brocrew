import { describe, expect, it } from 'vitest'
import { agentStateWords } from '../src/shared/agent-state'
import type { AgentState } from '../src/shared/agent-state-contracts'
import type { AgentIdentities } from '../src/shared/runtime-ipc'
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

describe('a phone row names the work first', () => {
  const named = listedConversationRow(host('named', waiting, 1, true), null, null)
  const numbered = listedConversationRow(host('numbered', waiting, 2, false), null, null)

  it('puts the work title first with no label, and keeps the whole title on its hover', () => {
    const view = conversationRowView(named, { ...context, form: 'phone' })
    expect(view.head).toBe('plain')
    expect(view.title).toBe('Build the menu page')
    expect(view.titleHint).toBe('W3 · Build the menu page')
    expect(view.topWord).toBeUndefined()
    expect(view.pieces).toEqual([])
  })

  it('says who it runs as and the short waiting words, and keeps the whole words for a reader', () => {
    const view = conversationRowView(named, { ...context, form: 'phone' })
    expect(view.status.profile).toBe('Worker')
    expect(view.status.word).toBe('waiting on Ada')
    expect(view.status.whole).toBe(`waiting on ${ADA}`)
    expect(view.status.detail).toBe(`waiting on ${ADA}`)
    expect(view.status.hint).toContain(`waiting on ${ADA}`)
  })

  it('draws a numbered worker with no work yet by its own name and number, once', () => {
    const view = conversationRowView(numbered, { ...context, form: 'phone' })
    expect(view.title).toBe('Worker (2)')
    expect(view.status.profile).toBeNull()
    expect(view.status.word).toBe('waiting on Ada')
  })

  it('draws a worker whose work has no title yet by its own name, with no label or repeat', () => {
    const untitledNamed = listedConversationRow(
      { ...host('untitled', waiting, 1, true), named: { label: 'W3', title: null } },
      null,
      null,
    )
    const view = conversationRowView(untitledNamed, { ...context, form: 'phone' })
    expect(view.title).toBe('Worker')
    expect(view.titleHint).toBe('W3')
    expect(view.status.profile).toBeNull()
    const second = listedConversationRow(
      { ...host('untitled-2', waiting, 2, true), named: { label: 'W3', title: null } },
      null,
      null,
    )
    expect(conversationRowView(second, { ...context, form: 'phone' }).title).toBe('Worker (2)')
  })

  it("keeps a numbered worker's number when its identity is known", () => {
    const agents = {
      identities: [{ id: 'worker', slug: 'builder', name: 'Builder' }],
    } as unknown as AgentIdentities
    const untitled = (number: number) =>
      listedConversationRow(
        { ...host(`known-${number}`, waiting, number, true), named: { label: 'W3', title: null } },
        null,
        null,
      )
    expect(conversationRowView(untitled(1), { ...context, agents, form: 'phone' }).title).toBe(
      'builder',
    )
    expect(conversationRowView(untitled(2), { ...context, agents, form: 'phone' }).title).toBe(
      'builder (2)',
    )
    const titled = conversationRowView(
      listedConversationRow(host('known-titled', waiting, 2, true), null, null),
      { ...context, agents, form: 'phone' },
    )
    expect(titled.status.profile).toBe('builder (2)')
  })

  it("says BroBot's own row in short words too, and leaves its title alone", () => {
    const brobot = listedConversationRow(
      { ...host('brobot', waiting, 1, false), identity: 'brobot', worker: undefined },
      null,
      null,
    )
    const phone = conversationRowView(brobot, { ...context, form: 'phone' })
    const mac = conversationRowView(brobot, context)
    expect(phone.head).toBe('brobot')
    expect(phone.title).toBe(mac.title)
    expect(phone.status.word).toBe('waiting on Ada')
    expect(phone.status.whole).toBe(`waiting on ${ADA}`)
    expect(mac.status.word).toBe(`waiting on ${ADA}`)
    expect(mac.status.whole).toBeUndefined()
  })

  it('keeps a count of more and how a piece ended after the title', () => {
    const more = listedConversationRow(
      {
        ...host('more', waiting, 1, true),
        named: { label: 'W3', title: 'Build the menu page', more: 2 },
      },
      null,
      null,
    )
    expect(conversationRowView(more, { ...context, form: 'phone' }).title).toBe(
      'Build the menu page (and 2 more)',
    )
    const ended = listedConversationRow(
      {
        ...host('ended', { is: 'idle' }, 1, true),
        named: { label: 'W3', title: 'Build the menu page', ended: 'answered' },
      },
      null,
      null,
    )
    const ends = conversationRowView(ended, { ...context, form: 'phone' })
    expect(ends.title).toBe('Build the menu page (answered)')
    expect(ends.titleHint).toBe('W3 · Build the menu page (answered)')
    expect(ends.status.word).toBe('idle · answered')
  })

  it('leaves the Mac rows as they were, and the status screen says the state', () => {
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
    expect(conversationRowView(active, { ...context, form: 'phone' }).status.word).toBe('active')
  })
})
