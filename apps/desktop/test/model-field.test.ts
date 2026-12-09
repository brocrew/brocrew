import { describe, expect, it } from 'vitest'
import { modelField, type ModelFieldWorld } from '../src/renderer/src/lib/model-field'
import type { ModelChoice } from '../src/shared/runtime-ipc'

/**
 * 310 §2 · **One `null` that meant three things.**
 *
 * Starting a Codex conversation with `+ New profile…` must not collapse a seven-row model
 * catalogue into a “provider default” box and one reasoning entry.
 *
 * ⛔ **Nothing was broken. Four different situations rendered the same plain box**, and the field
 * said which one it was in for none of them:
 *
 *  1. we never asked, because the profile does not exist yet;
 *  2. we asked and were refused;
 *  3. we are still asking;
 *  4. there is a list and you have not opened it.
 *
 * ⚑ **A pure function for the reason `home-attention.ts` is one** (305): nothing mounts a component
 * here, so a rule left inside a `computed` is a rule this file could only reach through HTML — and
 * the point of the fix is that the rule is ONE rule, read by the launcher and by the drawer.
 *
 * ⚠️ **Every case asserts the state AND a positive about the words**, because the discriminant alone
 * would pass over a function that returned the right label with an empty sentence — and the sentence
 * is the whole feature.
 */

const ROWS: ModelChoice[] = [
  { id: 'gpt-5.6-sol', label: 'GPT-5.6-Sol' },
  { id: 'gpt-5.3-codex-spark', label: 'GPT-5.3-Codex-Spark' },
]

function world(over: Partial<ModelFieldWorld> = {}): ModelFieldWorld {
  return {
    catalogue: { ok: true, models: ROWS },
    provider: 'codex',
    ...over,
  }
}

describe('310 §2 · the model field says WHICH silence it is in', () => {
  it('a provider that answered offers its rows, and says nothing else', () => {
    const field = modelField(world())
    expect(field.state).toBe('listed')
    expect(field.choices, 'the rows are handed through unchanged').toEqual(ROWS)
    // ⚠️ **The one `null` message, and it is a single meaning.** The menu IS the message here; a
    // sentence beside a working dropdown is noise. The paired positive is the line above.
    expect(field.message).toBeNull()
    expect(field.tone).toBe('note')
  })

  it('the host’s no-profile answer shows that the model list is coming', () => {
    const fromHost = modelField(world({ catalogue: { ok: false, reason: 'no-profile' } }))
    expect(fromHost.state).toBe('no-profile')
    expect(fromHost.choices).toBeNull()
    expect(fromHost.message).toBe('Models show after the first start.')
    // It is the normal path for a first conversation, not a fault.
    expect(fromHost.tone).toBe('note')
  })

  it('a probe still out says so, and does not read as an absent list', () => {
    const field = modelField(world({ catalogue: null }))
    expect(field.state).toBe('asking')
    expect(field.choices).toBeNull()
    expect(field.message).toBe("Loading codex's models…")
    expect(field.tone).toBe('note')
  })

  it('gives a setup instruction while keeping the diagnostic out of visible text', () => {
    const field = modelField(
      world({
        catalogue: {
          ok: false,
          reason: 'refused',
          detail: 'not logged in at /fictional/auth.json',
          setupRequired: true,
        },
      }),
    )
    expect(field.state).toBe('refused')
    expect(field.choices).toBeNull()
    expect(field.message).toBe("codex isn't set up. Set it up in Settings → Providers.")
    expect(field.detail).toBe('not logged in at /fictional/auth.json')
    expect(field.notSetUp).toBe(true)
    expect(field.retry).toBe(false)
  })

  it('offers a plain retry for failures that do not prove missing setup', () => {
    const field = modelField(
      world({
        catalogue: { ok: false, reason: 'refused', detail: 'network failed at /fictional/socket' },
      }),
    )
    expect(field.state).toBe('refused')
    expect(field.message).toBe("Couldn't load codex's models. Try again.")
    expect(field.detail).toBe('network failed at /fictional/socket')
    expect(field.retry).toBe(true)
  })

  it('⛔ an EMPTY list is the provider answering, never "we could not ask" (058 review’s rule)', () => {
    const field = modelField(world({ catalogue: { ok: true, models: [] } }))
    expect(field.state).toBe('empty')
    // The instruction is the same as a refusal's — no `datalist`, because an empty one is a
    // dropdown arrow onto nothing — and it is made in ONE place.
    expect(field.choices, 'no menu, which is what 058’s review established').toBeNull()
    // ⛔ …and the SENTENCE is not the same. This is the trap 310 §4 names: a reason that turned
    // "it said none" into "we could not ask" would assert an event that did not happen.
    expect(field.message).toContain('listed no models')
    expect(field.message).not.toContain('could not be asked')
    expect(field.tone).toBe('note')
  })

  it('a quit says it was US, and does not blame the provider for it', () => {
    // 070/068 finding 7: a probe the registry refused never started. Reporting it as a provider
    // failure would put "unavailable" against the one cause that has nothing to do with a provider.
    const field = modelField(world({ catalogue: { ok: false, reason: 'closing' } }))
    expect(field.state).toBe('closing')
    expect(field.message).toContain('BroCrew is closing')
    expect(field.message).not.toContain('could not be asked')
    expect(field.tone).toBe('note')
  })

  it('⛔ never names a provider it was not handed (039)', () => {
    // The renderer is forbidden from writing a provider's name down; `provider-neutrality.test.ts`
    // is the gate on the components, and this is the same rule on the function they read.
    for (const over of [
      {},
      { catalogue: null },
      { catalogue: { ok: false as const, reason: 'no-profile' as const } },
      { catalogue: { ok: true as const, models: [] } },
      { catalogue: { ok: false as const, reason: 'closing' as const } },
      { catalogue: { ok: false as const, reason: 'refused' as const, detail: 'x' } },
    ]) {
      const field = modelField(world({ ...over, provider: 'a-provider-we-invented' }))
      const words = field.message ?? ''
      expect(words, 'no hard-coded provider id').not.toMatch(/\bcodex\b/i)
      // ⚠️ `claude` appears in Claude's own capability reason, which arrives as data — so the
      // negative is scoped to the world this case built, where neither name was supplied.
      expect(words).not.toMatch(/\bclaude\b/i)
    }
    // The paired positive: the id it WAS handed does come through, in the states that name one.
    expect(modelField(world({ catalogue: null, provider: 'zzz' })).message).toContain('zzz')
  })
})

it('does not infer setup from native-looking diagnostic words without a supplied setup fact', () => {
  const field = modelField(
    world({
      catalogue: { ok: false, reason: 'refused', detail: 'auth.json not found; not logged in' },
    }),
  )
  expect(field.notSetUp).toBe(false)
  expect(field.retry).toBe(true)
  expect(field.message).toBe("Couldn't load codex's models. Try again.")
  expect(field.detail).toBe('auth.json not found; not logged in')
})
