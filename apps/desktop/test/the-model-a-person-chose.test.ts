import { describe, expect, it } from 'vitest'
import type { ModelChoice } from '@brobot2/runtime'
import { admitGive, type GiveFacts, type GivingConversation } from '../src/main/runtime/spawn-rails'
import { judgeAnAgentsChoice } from '../src/main/models/model-rails'
import { judgeAgainstTheList, theList } from '../src/shared/model-choice'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { CallerIdentity } from './helpers/test-host'

/**
 * What a give may name, and how a model and effort are judged against the provider's own list.
 *
 *  - **the give's shape** — the door takes a provider, a model and an effort; a provider the app
 *    does not know and an empty model are refused by name.
 *  - **the provider of a start** — the provider a give names, else its target agent's own, else
 *    the giver's.
 *  - **the rule** — `judgeAgainstTheList` and `judgeAnAgentsChoice` against lists shaped like the
 *    two the adapters really produce. No model id or effort level is written in the code under
 *    test: every verdict reads what the provider listed.
 */

const GIVER: GivingConversation = {
  sessionId: 'sess_parent',
  profileId: 'pm',
  provider: 'claude',
  cwd: '/tmp/model-work',
  approvalMode: 'ask',
}

/** The giver speaking as itself, the one caller a give is answered for. */
const BY_THE_GIVER: CallerIdentity = { ownerId: agentCallerId(GIVER.sessionId) }

/** A world in which `pm` gives `worker` work. Every test moves one fact. */
function facts(over: Partial<GiveFacts> = {}): GiveFacts {
  return {
    giver: () => GIVER,
    held: () => [{ piece: 'work_root', label: 'W1', root: true, giver: null, received: true }],
    drivenByTheTurn: () => null,
    agentExists: (slug) => slug === 'pm' || slug === 'worker',
    conversationAt: () => null,
    recentWith: () => ({ rows: [], more: false }),
    serviceAt: () => ({ is: 'normal' }),
    itsProvider: () => ({ provider: null, from: 'nothing-yet' }),
    theNamedModelsProvider: () => null,
    checkFolder: (path) => ({ ok: true, path }),
    ...over,
  }
}

const ask = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  definition_of_done: 'The requested result and its checks are recorded.',
  profile: 'worker',
  title: 'the work',
  brief: 'the work this is about',
  to: 'new',
  conversation_title: 'the job',
  connectionId: 'fictional:sign-in',
  model: 'fictional-model',
  ...over,
})

describe('the launch a give starts', () => {
  it('a giver naming a model and an effort is admitted, both carried as asked; a known provider is admitted and an unknown one is refused by name', () => {
    const named = admitGive(ask({ model: 'haiku', effort: 'low' }), BY_THE_GIVER, facts())
    if (!named.ok) throw new Error(named.refusal.reason)
    expect(named.asked).toMatchObject({ model: 'haiku', effort: 'low' })
    const chosen = admitGive(ask({ provider: 'codex' }), BY_THE_GIVER, facts())
    expect(chosen).toMatchObject({
      ok: true,
      goes: { to: 'a-new-conversation', start: { provider: 'codex' } },
    })
    const out = admitGive(ask({ provider: 'unregistered-fictional' }), BY_THE_GIVER, facts())
    if (out.ok) throw new Error('admitted an unknown provider')
    expect(out.refusal.rail).toBe('malformed-request')
    expect(JSON.stringify(out.refusal.detail)).toContain('provider')
    const blank = admitGive(ask({ model: '' }), BY_THE_GIVER, facts())
    expect(blank.ok ? 'admitted' : blank.refusal.rail).toBe('malformed-request')
  })

  it('starts on the target agent’s own provider, else the giver’s', () => {
    const start = (over: Partial<GiveFacts>) => {
      const out = admitGive(ask(), BY_THE_GIVER, facts(over))
      if (!out.ok) throw new Error(out.refusal.reason)
      if (out.goes.to !== 'a-new-conversation') throw new Error('the give found a conversation')
      return out.goes.start
    }
    expect(start({}).provider).toBe('claude')
    expect(start({ itsProvider: () => ({ provider: 'codex', from: 'saved' }) }).provider).toBe(
      'codex',
    )
  })

  it('refuses a name with no identity before reading anything about it', () => {
    const out = admitGive(ask({ profile: 'ghost' }), BY_THE_GIVER, facts())
    if (out.ok) throw new Error('gave work to a name with no identity')
    expect(out.refusal.rail).toBe('no-such-profile')
  })
})

/**
 * Claude's catalogue, as the adapter maps the SDK's: the `default` row marked the provider's
 * default, an alias carrying what it points at (`resolvedModel`), `high` the default effort of
 * every row that lists it, and `haiku` left undescribed.
 */
const CLAUDE_ROWS: ModelChoice[] = [
  {
    id: 'default',
    label: 'Default (recommended)',
    efforts: levels('low', 'medium', 'high', 'xhigh', 'max'),
    defaultEffort: 'high',
    isDefault: true,
  },
  {
    id: 'opus',
    label: 'Opus',
    resolvesTo: 'claude-opus-5-5',
    efforts: levels('low', 'medium', 'high', 'xhigh', 'max'),
    defaultEffort: 'high',
  },
  { id: 'haiku', label: 'Haiku' },
]
/** Codex's shape: efforts per model, not the same list for every row, and its default row marked. */
const CODEX_ROWS: ModelChoice[] = [
  {
    id: 'gpt-5.6-terra',
    label: 'terra',
    efforts: levels('low', 'medium', 'high', 'ultra'),
    defaultEffort: 'medium',
    isDefault: true,
  },
  {
    id: 'gpt-5.6-luna',
    label: 'luna',
    efforts: levels('low', 'medium', 'high'),
    defaultEffort: 'medium',
  },
]
function levels(...ids: string[]): { id: string; label: string }[] {
  return ids.map((id) => ({ id, label: id }))
}

describe('the list’s verdict — what the provider listed, and nothing written here', () => {
  it('🔴 a model the list does not hold is refused; one it holds — by its id, or what its alias points at — is admitted', () => {
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'sonnet-9', effort: null })).toBe(
      'model-not-offered',
    )
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'opus', effort: 'high' })).toBeNull()
    // What an alias points at is that alias's row, and is sent as named.
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'claude-opus-5-5', effort: 'max' })).toBeNull()
  })

  it('🔴 an effort is judged against THAT model’s row — and an undescribed row offers none', () => {
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'opus', effort: 'max' })).toBeNull()
    // ⛔ `haiku` carries no `efforts`: *the provider did not say* is not *it takes anything*.
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'haiku', effort: 'high' })).toBe(
      'effort-not-offered',
    )
    // ⚑ THE PAIR — and with none named, it is admitted: there is nothing to name.
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'haiku', effort: null })).toBeNull()
    // Every call names its effort: a model that offers efforts is never left without one.
    expect(judgeAgainstTheList(CLAUDE_ROWS, { model: 'opus', effort: null })).toBe(
      'effort-not-offered',
    )
    // ⚑ Per model on Codex: `ultra` is terra's and not luna's.
    expect(judgeAgainstTheList(CODEX_ROWS, { model: 'gpt-5.6-terra', effort: 'ultra' })).toBeNull()
    expect(judgeAgainstTheList(CODEX_ROWS, { model: 'gpt-5.6-luna', effort: 'ultra' })).toBe(
      'effort-not-offered',
    )
  })

  it('keeps the resolved model and passes an explicit effort through', () => {
    const codex = { rows: theList(CODEX_ROWS, []), notAsked: null }
    const onLuna = judgeAnAgentsChoice(
      { effort: 'ultra' },
      'codex',
      codex,
      { model: 'gpt-5.6-luna', effort: 'high' },
      'give',
    )
    expect(onLuna).toEqual({
      ok: true,
      chosen: { model: 'gpt-5.6-luna', effort: 'ultra' },
    })
    expect(
      judgeAnAgentsChoice(
        { effort: 'ultra' },
        'codex',
        codex,
        { model: 'gpt-5.6-terra', effort: 'high' },
        'give',
      ),
    ).toEqual({ ok: true, chosen: { model: 'gpt-5.6-terra', effort: 'ultra' } })
    // …and with no model to run it on, no pool stands in for one: refused, and said.
    const nowhere = judgeAnAgentsChoice({ effort: 'high' }, 'codex', codex, null, 'give')
    expect(nowhere).toMatchObject({ ok: false, refusal: { rail: 'models-unavailable' } })
    // …and a catalogue row without effort descriptions leaves the choice to the provider.
    const plain = { rows: theList([{ id: 'x', label: 'x' }], []), notAsked: null }
    expect(
      judgeAnAgentsChoice(
        { effort: 'high' },
        'claude',
        plain,
        { model: 'x', effort: null },
        'give',
      ),
    ).toEqual({ ok: true, chosen: { model: 'x', effort: 'high' } })
  })
})
