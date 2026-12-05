import { vi } from 'vitest'
import { connectionKindFixtures } from '../../look/fixtures/connection-reads'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'

export function connectedProviderReads() {
  return {
    connectionKinds: vi.fn<ClientProviderApi['connectionKinds']>(async (provider) =>
      connectionKindFixtures(provider),
    ),
    connectionViews: vi.fn<ClientProviderApi['connectionViews']>(async () => []),
    checkProviderAuth: vi.fn<ClientProviderApi['checkProviderAuth']>(async () => ({
      state: 'usable',
      login: 'account',
      expiresAt: null,
    })),
    apiKeyStatus: vi.fn<ClientProviderApi['apiKeyStatus']>(async () => ({
      provider: 'claude',
      set: false,
      setAt: null,
      inUse: false,
    })),
  }
}
