import {
  compatibilityConnectionId,
  type ConnectionAuthMethod,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { AppDatabase } from '../db/connection'
import {
  connectionIdNamed,
  connectionRowOf,
  nameConnectionRow,
} from '../database/sqlite/workspace/provider-connection-rows'
import type { UpdateProviderConnectionInput } from '../../shared/provider-connection-edit'

export class ProviderConnectionUnavailable extends Error {
  constructor(message = 'The selected connection is unavailable') {
    super(message)
  }
}

function compatibilityRecord(
  db: AppDatabase,
  provider: Provider,
  method: ConnectionAuthMethod,
): ProviderConnection | null {
  const row = connectionRowOf(db, compatibilityConnectionId(provider, method))
  const source = method === 'api-key' ? 'provider-api-key' : 'provider-sign-in'
  if (
    !row ||
    row.provider !== provider ||
    row.auth_method !== method ||
    row.credential_source !== source ||
    row.base_url !== null ||
    row.enabled !== 1 ||
    row.contract_version !== 1 ||
    !row.name.trim()
  )
    return null
  return {
    id: row.id,
    provider,
    name: row.name,
    description: row.description,
    authMethod: method,
    credentialSource: source,
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  }
}

/** No probe, setup or directory access; additional rows remain unavailable until qualified. */
export function listProviderConnections(db: AppDatabase, provider: Provider): ProviderConnection[] {
  return (['sign-in', 'api-key'] as const).flatMap((method) => {
    const record = compatibilityRecord(db, provider, method)
    return record ? [record] : []
  })
}

/**
 * A choice nobody made, a new conversation's or one from before choices were recorded, runs on the
 * sign-in. A saved key is taken unasked only where there is no sign-in.
 */
export function resolveProviderConnection(
  db: AppDatabase,
  selection: {
    readonly provider: Provider
    readonly connectionId?: string | null
    readonly keySaved: boolean
    /** Whether the provider has a sign-in here; left out, it does. */
    readonly signInHeld?: () => boolean
  },
): ProviderConnection {
  const { provider, keySaved } = selection
  const requested = selection.connectionId
  const connectionId =
    requested == null ? requested : (connectionIdNamed(db, provider, requested) ?? requested)
  const unasked = (): 'sign-in' | 'api-key' =>
    keySaved && selection.signInHeld?.() === false ? 'api-key' : 'sign-in'
  const method =
    connectionId == null
      ? unasked()
      : connectionId === compatibilityConnectionId(provider, 'api-key')
        ? 'api-key'
        : connectionId === compatibilityConnectionId(provider, 'sign-in')
          ? 'sign-in'
          : null
  const record = method === null ? null : compatibilityRecord(db, provider, method)
  if (!record) throw new ProviderConnectionUnavailable()
  return record
}

/** Rename an existing supported connection without changing its route or recorded bindings. */
export function updateProviderConnection(
  db: AppDatabase,
  input: UpdateProviderConnectionInput,
): ProviderConnection {
  const selected = listProviderConnections(db, input.provider).find(
    (row) => row.id === input.connectionId,
  )
  if (!selected) throw new ProviderConnectionUnavailable()
  const name = input.name.trim()
  if (!name) throw new Error('Give this connection a name.')
  const description = input.description?.trim() || null
  if (!nameConnectionRow(db, { id: selected.id, provider: input.provider }, name, description))
    throw new Error('A connection with this name already exists.')
  return { ...selected, name, description }
}
