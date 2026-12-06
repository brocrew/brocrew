import type { Provider } from './providers'
import type { ConnectionAuthMethod, ConnectionCredentialSource } from './provider-capabilities'
export type {
  ConnectionAuthMethod,
  ConnectionCredentialSource,
  ProviderConnectionCapabilities,
} from './provider-capabilities'

/** A reference to configuration; never a credential or a provider/agent state directory. */
export interface ProviderConnection {
  readonly id: string
  readonly provider: Provider
  readonly name: string
  readonly description?: string | null
  readonly authMethod: ConnectionAuthMethod
  readonly credentialSource: ConnectionCredentialSource
  readonly baseUrl: string | null
  readonly enabled: boolean
  readonly contractVersion: 1
}

/** A connection that is not there to be used: none recorded under that id, or one of another provider. */
export class ProviderConnectionUnavailable extends Error {
  constructor(message = 'The selected connection is unavailable') {
    super(message)
  }
}

/** Stable identifiers have no dependency on this computer's paths or login identity. */
export function compatibilityConnectionId(
  provider: Provider,
  method: ConnectionAuthMethod,
): string {
  return `${provider}:${method}`
}

/**
 * An added connection's id, for what it keeps of its own. Every connection, the built-in ones too,
 * has its own model list; all of a provider's connections share one program folder.
 */
export function additionalConnectionId(
  provider: Provider,
  connectionId?: string | null,
): string | undefined {
  return connectionId == null ||
    connectionId === compatibilityConnectionId(provider, 'sign-in') ||
    connectionId === compatibilityConnectionId(provider, 'api-key')
    ? undefined
    : connectionId
}
