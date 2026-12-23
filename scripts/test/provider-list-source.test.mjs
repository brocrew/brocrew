import { describe, expect, it } from 'vitest'
import { providerRosterFrom } from '../lib/app-source.mjs'

const source = `
  // const PROVIDER_DESCRIPTORS = [{ id: 'decoy', defaults: { conversation: true } }]
  export const PROVIDER_DESCRIPTORS = [
    { id: 'alpha', displayName: 'Alpha', defaults: { conversation: false } },
    { id: 'beta', displayName: 'Beta', defaults: { conversation: true } },
  ] as const satisfies readonly Descriptor[]
`

describe('the source reader for the provider list', () => {
  it('reads ids and display names in declaration order, ignoring prose', () => {
    expect(providerRosterFrom(source)).toEqual([
      { provider: 'alpha', name: 'Alpha' },
      { provider: 'beta', name: 'Beta' },
    ])
  })

  it('stops on an empty, duplicate or computed roster', () => {
    expect(() => providerRosterFrom('const PROVIDER_DESCRIPTORS = []')).toThrow(/no roster/)
    expect(() => providerRosterFrom('export const PROVIDER_DESCRIPTORS = make()')).toThrow(/array/)
    expect(() => providerRosterFrom(source.replace("id: 'beta'", "id: 'alpha'"))).toThrow(
      /duplicate/,
    )
    expect(() =>
      providerRosterFrom(source.replace("displayName: 'Alpha'", 'displayName: name()')),
    ).toThrow(/unreadable/)
  })
})
