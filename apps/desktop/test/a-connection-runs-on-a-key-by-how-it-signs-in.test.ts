import { describe, expect, it, vi } from 'vitest'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { runsOnAKeyOver } from '../src/main/connections/program-login'

/**
 * Card 1000: whether a connection runs on a key is the connections layer's to say, from how the
 * connection signs in. The door only forwards it.
 */

function aConnection(
  id: string,
  provider: Provider,
  authMethod: ProviderConnection['authMethod'],
): ProviderConnection {
  return {
    id,
    provider,
    name: `Fictional ${id}`,
    authMethod,
    credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  }
}

const noneRemoved = () => undefined

describe('whether a connection runs on a key', () => {
  it('reads how a recorded connection signs in', () => {
    const runsOnAKey = runsOnAKeyOver(
      () => [
        aConnection('fictional-key', 'codex', 'api-key'),
        aConnection('fictional-login', 'claude', 'sign-in'),
      ],
      noneRemoved,
    )
    expect(runsOnAKey('fictional-key')).toBe(true)
    expect(runsOnAKey('fictional-login')).toBe(false)
  })

  it('reads a connection removed since, by the provider it was removed from', () => {
    const removed = vi.fn((provider: Provider, id: string) =>
      provider === 'codex' && id === 'fictional-gone'
        ? aConnection(id, provider, 'api-key')
        : undefined,
    )
    const runsOnAKey = runsOnAKeyOver(() => [], removed)
    expect(runsOnAKey('fictional-gone')).toBe(true)
  })

  it('knows a built-in id before any record of it exists', () => {
    const runsOnAKey = runsOnAKeyOver(() => [], noneRemoved)
    expect(runsOnAKey('claude:api-key')).toBe(true)
    expect(runsOnAKey('claude:sign-in')).toBe(false)
    expect(runsOnAKey('codex:api-key')).toBe(true)
    expect(runsOnAKey('codex:sign-in')).toBe(false)
  })

  it('answers nothing for an id nobody knows', () => {
    expect(runsOnAKeyOver(() => [], noneRemoved)('fictional-nobody')).toBeUndefined()
  })

  it('does not read a found connection again: how it signs in never changes', () => {
    const recorded = vi.fn(() => [aConnection('fictional-key', 'codex', 'api-key')])
    const runsOnAKey = runsOnAKeyOver(recorded, noneRemoved)
    expect(runsOnAKey('fictional-key')).toBe(true)
    expect(runsOnAKey('fictional-key')).toBe(true)
    expect(recorded).toHaveBeenCalledTimes(1)
  })

  it('reads again an id nothing knew, in case it is recorded after', () => {
    let list: ProviderConnection[] = []
    const runsOnAKey = runsOnAKeyOver(() => list, noneRemoved)
    expect(runsOnAKey('fictional-late')).toBeUndefined()
    list = [aConnection('fictional-late', 'claude', 'api-key')]
    expect(runsOnAKey('fictional-late')).toBe(true)
  })
})
