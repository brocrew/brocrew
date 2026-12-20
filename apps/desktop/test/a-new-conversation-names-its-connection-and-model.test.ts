import { describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { admitGive, type GiveFacts } from '../src/main/runtime/spawn-rails'

const PLANNER = { ownerId: 'mcp:planner' }

const facts = (provider: Provider, over: Partial<GiveFacts> = {}): GiveFacts => ({
  giver: () => ({
    sessionId: 'pm-session',
    profileId: 'pm',
    provider,
    cwd: '/work',
    approvalMode: 'ask',
  }),
  held: () => [{ piece: 'work_root', label: 'W1', root: true, giver: null, received: true }],
  drivenByTheTurn: () => null,
  agentExists: () => true,
  conversationAt: () => null,
  recentWith: () => ({ rows: [], more: false }),
  serviceAt: () => ({ is: 'normal' }),
  itsProvider: () => ({ provider, from: 'saved' }),
  theNamedModelsProvider: () => null,
  checkFolder: (path) => ({ ok: true, path }),
  ...over,
})

const give = (provider: Provider, extra: Record<string, unknown>, over: Partial<GiveFacts> = {}) =>
  admitGive(
    {
      definition_of_done: 'The requested result is recorded.',
      profile: 'worker',
      title: 'A job',
      brief: 'Do the job.',
      to: 'new',
      conversation_title: 'A job',
      ...extra,
    },
    PLANNER,
    facts(provider, over),
  )

const providers = [
  ['claude', 'claude:sign-in', 'sonnet'],
  ['opencode', 'opencode:fictional-endpoint', 'fictional-small'],
] as const

describe.each(providers)('a new %s conversation', (provider, connection, model) => {
  it('is refused when it names neither', () => {
    const answer = give(provider, {})
    expect(answer.ok).toBe(false)
    if (answer.ok) return
    expect(answer.refusal.rail).toBe('name-the-connection-and-model')
    expect(answer.refusal.detail.missing).toEqual(['connectionId', 'model'])
  })

  it('is refused when it names a model but no connection', () => {
    const answer = give(provider, { model })
    expect(answer.ok).toBe(false)
    if (answer.ok) return
    expect(answer.refusal.detail.missing).toEqual(['connectionId'])
  })

  it('is refused when it names a connection but no model', () => {
    const answer = give(provider, { connectionId: connection })
    expect(answer.ok).toBe(false)
    if (answer.ok) return
    expect(answer.refusal.detail.missing).toEqual(['model'])
  })

  it('starts when it names both', () => {
    const answer = give(provider, { connectionId: connection, model })
    expect(answer.ok).toBe(true)
  })

  it('does not ask a give to an existing conversation to name them', () => {
    const answer = give(
      provider,
      { to: 'W2' },
      { conversationAt: () => ({ conversation: 'c1', profileId: 'worker', provider }) },
    )
    expect(answer.ok).toBe(true)
  })
})
