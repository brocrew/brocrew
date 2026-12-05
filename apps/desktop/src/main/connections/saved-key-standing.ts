import type { AuthState } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ApiKeyStatus } from '../../shared/runtime-ipc'
import type { KeyRefusals } from './key-refusals'

/** Where a connection stands by what Connections itself knows, and whether a picker offers it. */
export interface OwnStanding {
  readonly offered: boolean
  readonly auth: AuthState
}

/** What the app knows of its saved keys. */
export interface SavedKeys {
  status(provider: Provider, connectionId: string): ApiKeyStatus
  refreshStatus?(provider: Provider, connectionId: string): Promise<ApiKeyStatus>
}

/**
 * What Connections itself knows of where a connection stands: for one that takes a key, from what is
 * saved and what was refused; `null` for any other, which the program's check answers.
 */
export function ownStandingOf(
  connection: Pick<ProviderConnection, 'id' | 'provider' | 'authMethod'> | undefined,
  keys: SavedKeys | undefined,
  refusals: KeyRefusals,
): Promise<OwnStanding> | null {
  if (connection?.authMethod !== 'api-key') return null
  return standingOfItsKey(connection.provider, connection.id, keys, refusals)
}

async function standingOfItsKey(
  provider: Provider,
  connectionId: string,
  keys: SavedKeys | undefined,
  refusals: KeyRefusals,
): Promise<OwnStanding> {
  const key = await (keys?.refreshStatus?.(provider, connectionId) ??
    keys?.status(provider, connectionId))
  if (!key?.set) return { offered: false, auth: { state: 'absent', reason: 'Save an API key.' } }
  return { offered: true, auth: stateOf(key, refusals.against(connectionId, key.setAt)) }
}

function stateOf(key: ApiKeyStatus, held: ReturnType<KeyRefusals['against']>): AuthState {
  if (!key.inUse)
    return { state: 'absent', reason: key.unreadableReason ?? 'Replace the saved API key.' }
  if (held.rejected) return { state: 'stale', reason: 'Key refused.' }
  if (held.unpaidAt !== undefined)
    return { state: 'absent', reason: 'Add credit or replace the API key.' }
  return { state: 'usable', login: 'api-key', expiresAt: null }
}
