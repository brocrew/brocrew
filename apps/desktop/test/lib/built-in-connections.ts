import type { Provider, ProviderConnection } from '@brobot2/shared'

/** The built-in connection a host is asked for: the key's by its id, else the sign-in's. */
export function builtInConnection(provider: Provider, id?: string | null): ProviderConnection {
  const method = id === `${provider}:api-key` ? 'api-key' : 'sign-in'
  return {
    id: `${provider}:${method}`,
    provider,
    name: method,
    authMethod: method,
    credentialSource: method === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  }
}
