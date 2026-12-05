import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { describe, expect, it } from 'vitest'
import { groupLabel } from '../src/renderer/src/lib/command-palette'
import { heldProviderName, holdProviderNames } from '../src/renderer/src/lib/held-provider-names'
import { stopUnansweredSays } from '../src/renderer/src/lib/stop-unanswered'

/**
 * Words built with no client, such as the transcript's lines and the palette's sentences, name a
 * provider only as the window's catalogue answered it. Until it answers they use the generic words.
 */
const ONE = PROVIDER_DESCRIPTORS[0]!.id
const SUPPLIED = PROVIDER_DESCRIPTORS.map((one) => ({ ...one, displayName: `Supplied ${one.id}` }))
const FACT = { by: 'a-person', waitedMs: 2_000 } as const

describe('provider names with no client', () => {
  // In this order: the held answer belongs to the window, and this file is one window.
  it('before the catalogue answers, no name is held and a sentence says the provider', () => {
    expect(heldProviderName(ONE)).toBeUndefined()
    expect(stopUnansweredSays(FACT, ONE)).toBe(stopUnansweredSays(FACT, null))
    expect(groupLabel('agent', { provider: ONE, set: null, dropped: 0 })).toBe(
      "The provider's own commands",
    )
  })

  it('once it answers, the same sentences say the name the catalogue supplied', () => {
    holdProviderNames(SUPPLIED)
    expect(heldProviderName(ONE)).toBe(`Supplied ${ONE}`)
    expect(stopUnansweredSays(FACT, ONE)).toMatch(new RegExp(`^Supplied ${ONE} has not answered`))
    expect(groupLabel('agent', { provider: ONE, set: null, dropped: 0 })).toBe(
      `Supplied ${ONE}'s own commands`,
    )
  })
})
