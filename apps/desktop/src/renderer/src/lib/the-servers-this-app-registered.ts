import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import { agoWords } from './clock'
import { EXTERNAL_MCP_EVERYONE } from '../../../shared/external-mcp'
import type {
  AgentIdentities,
  CapabilityStatus,
  Provider,
  ProviderCapabilityMap,
} from '../../../shared/runtime-ipc'

export interface RegisteredServer {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly reachSays: string
  readonly registeredAt: number
}

/** null gives an empty list; the caller tells not loaded from none via store.loaded/loadError. */
export function registeredServers(identities: AgentIdentities | null): readonly RegisteredServer[] {
  if (identities === null) return []
  return identities.externalMcpServers.map((server) => ({
    id: server.id,
    name: server.name,
    url: server.url,
    reachSays: EXTERNAL_MCP_EVERYONE,
    registeredAt: server.registeredAt,
  }))
}

/** No minute clock: past the first hour these words change at most once an hour. */
export function registeredWords(registeredAt: number, now: number): string {
  return `Registered ${agoWords(registeredAt, now)}`
}

export interface ProviderStanding {
  readonly provider: Provider
  /** True only for available. Tells whether says describes a capability or its absence. */
  readonly handsThemOver: boolean
  readonly says: string
}

/** Fallback for an available entry without a note. */
export const A_PROVIDER_THAT_SAID_ONLY_YES = 'Available on this provider.'

/** Shows each provider's declared words rather than composing a sentence. */
export function whatEachProviderDoesWithThem(
  capabilities: ProviderCapabilityMap | null,
): readonly ProviderStanding[] {
  if (capabilities === null) return []
  return OFFERED_PROVIDERS.flatMap((provider) => {
    const status: CapabilityStatus | undefined = capabilities[provider]?.externalMcpServers
    if (status === undefined) return []
    return [
      {
        provider,
        handsThemOver: status.state === 'available',
        says:
          status.state === 'available'
            ? (status.note ?? A_PROVIDER_THAT_SAID_ONLY_YES)
            : status.reason,
      },
    ]
  })
}
