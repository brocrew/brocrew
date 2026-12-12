import { describe, expect, it } from 'vitest'
import { admitGive, type GiveFacts } from '../src/main/runtime/spawn-rails'

const PLANNER = { ownerId: 'mcp:planner' }

const facts = (over: Partial<GiveFacts> = {}): GiveFacts => ({
  giver: () => ({
    sessionId: 'pm-session',
    profileId: 'pm',
    provider: 'claude',
    cwd: '/work',
    approvalMode: 'ask',
  }),
  held: () => [{ piece: 'work_root', label: 'W1', root: true, giver: null, received: true }],
  drivenByTheTurn: () => null,
  agentExists: () => true,
  conversationAt: () => null,
  recentWith: () => ({ rows: [], more: false }),
  serviceAt: () => ({ is: 'normal' }),
  itsProvider: () => ({ provider: 'claude', from: 'saved' }),
  theNamedModelsProvider: () => null,
  checkFolder: (path) => ({ ok: true, path }),
  connectionChoices: () => [
    'subscription (claude:sign-in), Claude',
    'Codex (codex:sign-in), Codex',
  ],
  modelChoices: () => ['Claude: sonnet, opus', 'Codex: gpt-6.2-sol'],
  ...over,
})

const give = (extra: Record<string, unknown>, over: Partial<GiveFacts> = {}) =>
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
    facts(over),
  )

describe('a new conversation names its connection and model', () => {
  it('is refused when it names neither, and the refusal lists the choices', () => {
    const answer = give({})
    expect(answer.ok).toBe(false)
    if (answer.ok) return
    expect(answer.refusal.rail).toBe('name-the-connection-and-model')
    expect(answer.refusal.detail.missing).toEqual(['connectionId', 'model'])
    expect(answer.refusal.reason).toContain('claude:sign-in')
    expect(answer.refusal.reason).toContain('sonnet, opus')
  })

  it('is refused when it names a model but no connection', () => {
    const answer = give({ model: 'sonnet' })
    expect(answer.ok).toBe(false)
    if (answer.ok) return
    expect(answer.refusal.detail.missing).toEqual(['connectionId'])
  })

  it('is refused when it names a connection but no model', () => {
    const answer = give({ connectionId: 'claude:sign-in' })
    expect(answer.ok).toBe(false)
    if (answer.ok) return
    expect(answer.refusal.detail.missing).toEqual(['model'])
  })

  it('starts when it names both', () => {
    const answer = give({ connectionId: 'claude:sign-in', model: 'sonnet' })
    expect(answer.ok).toBe(true)
  })

  it('does not ask a give to an existing conversation to name them', () => {
    const answer = give(
      { to: 'W2' },
      { conversationAt: () => ({ conversation: 'c1', profileId: 'worker', provider: 'claude' }) },
    )
    expect(answer.ok).toBe(true)
  })
})
