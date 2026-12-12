import { randomUUID } from 'node:crypto'
import {
  additionalConnectionId,
  compatibilityConnectionId,
  ProviderConnectionUnavailable,
  SUPPORTED_PROVIDERS,
  type ConnectionAuthMethod,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { AppDatabase } from '../db/session-store'
import {
  connectionIdNamed,
  connectionIsRecorded,
  connectionRowOf,
  deleteConnectionRow,
  disableConnectionRow,
  enabledConnectionRows,
  insertConnectionRow,
  moveConnectionRecords,
  nameConnectionRow,
  type ConnectionRow,
} from '../database/sqlite/workspace/provider-connection-rows'
import type { UpdateProviderConnectionInput } from '../../shared/provider-connection-edit'
import type { ApiKeys } from './secrets'

/** The row as a connection of this provider, enabled or not; `null` when it is none. */
function connectionOf(
  row: ConnectionRow | undefined,
  provider: Provider,
): ProviderConnection | null {
  if (!row || row.provider !== provider) return null
  const method: ConnectionAuthMethod = row.auth_method === 'api-key' ? 'api-key' : 'sign-in'
  const source = method === 'api-key' ? 'provider-api-key' : 'provider-sign-in'
  if (
    row.auth_method !== method ||
    row.credential_source !== source ||
    row.base_url !== null ||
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
    ...(row.ssh_host === null ? {} : { sshHost: row.ssh_host }),
    enabled: row.enabled === 1,
  }
}

function enabledRecord(db: AppDatabase, provider: Provider, id: string): ProviderConnection | null {
  const record = connectionOf(connectionRowOf(db, id), provider)
  return record?.enabled === true ? record : null
}

/** No probe, setup or directory access. */
export function listProviderConnections(db: AppDatabase, provider: Provider): ProviderConnection[] {
  return enabledConnectionRows(db, provider).flatMap((row) => {
    const record = connectionOf(row, provider)
    return record ? [record] : []
  })
}

/** A removed connection that something still records, to say which one it lost. */
export function removedProviderConnection(
  db: AppDatabase,
  provider: Provider,
  connectionId: string,
): ProviderConnection | undefined {
  const record = connectionOf(connectionRowOf(db, connectionId), provider)
  return record?.enabled === false ? record : undefined
}

/** Every connection that takes a key. */
export function keyConnectionIds(db: AppDatabase): string[] {
  return SUPPORTED_PROVIDERS.flatMap((provider) =>
    listProviderConnections(db, provider)
      .filter((row) => row.authMethod === 'api-key')
      .map((row) => row.id),
  )
}

/**
 * A choice nobody made, a new conversation's or one from before choices were recorded, runs on the
 * sign-in. A saved key is taken unasked only where there is no sign-in: the built-in key, else the
 * first added connection that has its key.
 */
export function resolveProviderConnection(
  db: AppDatabase,
  selection: {
    readonly provider: Provider
    readonly connectionId?: string | null
    readonly keySaved: boolean
    /** Whether an added connection has its own key; left out, none has. */
    readonly addedKeySaved?: (connectionId: string) => boolean
    /** Whether the provider has a sign-in here; left out, it does. */
    readonly signInHeld?: () => boolean
  },
): ProviderConnection {
  const { provider, keySaved } = selection
  const requested = selection.connectionId
  const connectionId =
    requested == null ? requested : (connectionIdNamed(db, provider, requested) ?? requested)
  const unasked = (): string => {
    const keyed = keySaved
      ? compatibilityConnectionId(provider, 'api-key')
      : listProviderConnections(db, provider).find(
          ({ id }) =>
            additionalConnectionId(provider, id) !== undefined && selection.addedKeySaved?.(id),
        )?.id
    return keyed !== undefined && selection.signInHeld?.() === false
      ? keyed
      : compatibilityConnectionId(provider, 'sign-in')
  }
  const record = enabledRecord(db, provider, connectionId ?? unasked())
  if (!record) throw new ProviderConnectionUnavailable()
  return record
}

/** Rename an existing supported connection without changing its route or recorded bindings. */
export function updateProviderConnection(
  db: AppDatabase,
  input: UpdateProviderConnectionInput,
): ProviderConnection {
  const selected = enabledRecord(db, input.provider, input.connectionId)
  if (!selected) throw new ProviderConnectionUnavailable()
  const name = givenName(input.name)
  const description = input.description?.trim() || null
  if (!nameConnectionRow(db, { id: selected.id, provider: input.provider }, name, description))
    throw nameTaken()
  return { ...selected, name, description }
}

const nameTaken = (): Error => new Error('A connection with this name already exists.')

function givenName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Give this connection a name.')
  return trimmed
}

/** Add a key connection; a provider's one subscription is built in. Its key is saved apart. */
export function addProviderConnection(
  db: AppDatabase,
  input: { readonly provider: Provider; readonly name: string },
): ProviderConnection {
  const id = randomUUID()
  const added = insertConnectionRow(db, {
    id,
    provider: input.provider,
    name: givenName(input.name),
    description: null,
    auth_method: 'api-key',
    credential_source: 'provider-api-key',
    base_url: null,
    enabled: 1,
    contract_version: 1,
  })
  if (!added) throw nameTaken()
  return enabledRecord(db, input.provider, id)!
}

/**
 * Add a server: a sign-in connection that runs on an SSH host. It signs in on that server, so this
 * Mac's own sign-in is not part of it.
 */
export function addServerConnection(
  db: AppDatabase,
  input: { readonly provider: Provider; readonly name: string; readonly host: string },
): ProviderConnection {
  const host = input.host.trim()
  if (!host) throw new Error('Give this server an SSH host.')
  const id = randomUUID()
  const added = insertConnectionRow(db, {
    id,
    provider: input.provider,
    name: givenName(input.name),
    description: null,
    auth_method: 'sign-in',
    credential_source: 'provider-sign-in',
    base_url: null,
    ssh_host: host,
    enabled: 1,
    contract_version: 1,
  })
  if (!added) throw nameTaken()
  return enabledRecord(db, input.provider, id)!
}

/** The first of `Name (removed)`, `Name (removed 2)`, … that `taken` accepts. */
function underARemovedName(name: string, taken: (removed: string) => boolean): void {
  let number = 1
  while (!taken(`${name} (removed${number === 1 ? '' : ` ${number}`})`)) number++
}

/**
 * The first key's row stays for the next key, so what ran on the removed one moves to a disabled
 * row of its own: the next key never reaches it unasked.
 */
function leaveTheBuiltInKey(db: AppDatabase, removed: ProviderConnection): void {
  const id = randomUUID()
  db.transaction(() => {
    underARemovedName(removed.name, (name) =>
      insertConnectionRow(db, {
        id,
        provider: removed.provider,
        name,
        description: null,
        auth_method: 'api-key',
        credential_source: 'provider-api-key',
        base_url: null,
        enabled: 0,
        contract_version: 1,
      }),
    )
    moveConnectionRecords(db, removed.id, id)
  })()
}

/**
 * Remove a connection and its key. The built-in rows stay. What records a removed key connection is
 * unavailable until someone picks another: its row stays, disabled and renamed.
 */
export async function removeProviderConnection(
  db: AppDatabase,
  keys: Pick<ApiKeys, 'remove'>,
  input: { readonly provider: Provider; readonly connectionId: string },
): Promise<void> {
  const { provider, connectionId } = input
  if (connectionId === compatibilityConnectionId(provider, 'sign-in'))
    throw new Error('The subscription can’t be removed.')
  const selected = enabledRecord(db, provider, connectionId)
  if (!selected) throw new ProviderConnectionUnavailable()
  await keys.remove(provider, connectionId)
  const recorded = connectionIsRecorded(db, connectionId)
  if (connectionId === compatibilityConnectionId(provider, 'api-key')) {
    if (recorded) leaveTheBuiltInKey(db, selected)
    return
  }
  if (!recorded) {
    deleteConnectionRow(db, connectionId)
    return
  }
  underARemovedName(selected.name, (name) => disableConnectionRow(db, connectionId, name))
}
