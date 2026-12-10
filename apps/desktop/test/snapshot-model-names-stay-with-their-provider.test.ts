import { expect, it } from 'vitest'
import { snapshotFor } from '../src/main/provider-snapshots'
import type { ProviderSnapshotFile } from '../src/shared/provider-snapshots'

function capture(provider: 'claude' | 'codex'): ProviderSnapshotFile {
  return {
    provider,
    version: '1.0.0',
    label: 'fictional capture',
    defaultModel: 'birch',
    notes: [],
    models: {
      birch: { shape: 'messages', alsoCalled: ['birch-alias'], parts: [] },
    },
    texts: {},
  }
}

const files = () => ({ claude: capture('claude'), codex: capture('codex'), opencode: null })

it('uses each provider’s own model-name rules when looking up captures', () => {
  const captures = files()
  expect(snapshotFor('claude', 'birch[1m]', captures)).toMatchObject({
    found: true,
    snapshot: { model: 'birch' },
  })
  expect(snapshotFor('claude', 'birch-alias[1m]', captures)).toMatchObject({
    found: true,
    snapshot: { model: 'birch' },
  })
  expect(snapshotFor('codex', 'birch[1m]', captures)).toEqual({
    found: false,
    why: 'birch[1m] was not captured fictional capture.',
    models: ['birch'],
  })
  expect(snapshotFor('codex', 'birch-alias', captures)).toMatchObject({
    found: true,
    snapshot: { model: 'birch' },
  })
})

it.each(['claude', 'codex'] as const)(
  'an exact captured model name wins over its normalized form on %s',
  (provider) => {
    const captures = files()
    captures[provider] = {
      ...captures[provider],
      models: {
        ...captures[provider].models,
        'birch[1m]': { shape: 'messages', alsoCalled: [], parts: [] },
      },
    }
    expect(snapshotFor(provider, 'birch[1m]', captures)).toMatchObject({
      found: true,
      snapshot: { model: 'birch[1m]' },
    })
  },
)
