import { expect, it, vi } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import { ProviderCredentials } from '../src/main/runtime/host-split/provider-credentials'

it.each(['claude', 'codex', 'opencode'] as const)(
  '%s: adding a key retains the existing connection-scoped login notification',
  async (provider) => {
    const connection: ProviderConnection = {
      id: 'fictional-new-key',
      provider,
      name: 'Fictional key',
      authMethod: 'api-key',
      credentialSource: 'provider-api-key',
      enabled: true,
    }
    const providersMoved = vi.fn()
    const forgetTheUsageOfALogin = vi.fn()
    const letTheWakeUpsWaitingForItsKeyGo = vi.fn()
    const credentials = new ProviderCredentials(
      () =>
        ({
          door: { connections: { add: async () => ({ connection }) } },
        }) as never,
      {
        slots: () => new Map(),
        providerLimitFacts: () => ({ retireHistory() {} }),
        publishProviderLimitFactsSoon() {},
        providersMoved,
        forgetTheUsageOfALogin,
        letTheWakeUpsWaitingForItsKeyGo,
      } as never,
    )
    const mark = credentials.keyChange()
    await credentials.addConnection({
      provider,
      kindId: `${provider}-api-key`,
      name: connection.name,
      fields: { key: 'fictional-key' },
    })
    expect(credentials.keyChangedSince(connection.id, mark)).toBe(true)
    expect(credentials.keyChangedSince('fictional-other-key', mark)).toBe(false)
    expect(forgetTheUsageOfALogin).toHaveBeenCalledWith(provider, connection.id)
    expect(letTheWakeUpsWaitingForItsKeyGo).toHaveBeenCalledWith(connection.id)
    expect(providersMoved.mock.calls).toEqual([
      [{ what: 'login', provider }],
      [{ what: 'connections', provider }],
    ])
  },
)
