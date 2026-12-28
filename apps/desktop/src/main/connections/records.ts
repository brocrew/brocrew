import { randomUUID } from 'node:crypto'
import {
  additionalConnectionId,
  compatibilityConnectionId,
  ProviderConnectionUnavailable,
  hasProgramSignIn,
  SUPPORTED_PROVIDERS,
  type ConnectionAuthMethod,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { AppDatabase } from '../db/connection'
import {
  connectionIdNamed,
  connectionIsRecorded,
  connectionRowOf,
  deleteConnectionRow,
  disableConnectionRow,
  enableConnectionRow,
  enabledConnectionRows,
  insertConnectionRow,
  moveConnectionRecords,
  nameConnectionRow,
  removedServerRow,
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
  const baseUrl = row.base_url ?? undefined
  const noKey = baseUrl !== undefined && method === 'sign-in'
  if (
    row.auth_method !== method ||
    row.credential_source !== source ||
    (baseUrl !== undefined && hasProgramSignIn(provider)) ||
    row.contract_version !== 1 ||
    !row.name.trim()
  )
    return null
  return {
    id: row.id,
    provider,
    name: row.name,
    description: row.description,
    // The existing no-key row encoding still has the sign-in pair in SQLite. An
    // inference endpoint on that pair uses no program sign-in.
    authMethod: noKey ? 'none' : method,
    credentialSource: noKey ? 'none' : source,
    ...(baseUrl === undefined ? {} : { baseUrl }),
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

/** An enabled connection that reads files from exactly the same SSH address. */
export function anotherConnectionToServer(
  db: AppDatabase,
  id: string,
): ProviderConnection | undefined {
  const previous = connectionRowOf(db, id)
  if (previous?.enabled !== 0 || previous.ssh_host === null) return undefined
  return SUPPORTED_PROVIDERS.flatMap((provider) => listProviderConnections(db, provider)).find(
    (connection) => connection.sshHost === previous.ssh_host,
  )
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
  const unasked = (): string | undefined => {
    if (!hasProgramSignIn(provider))
      return listProviderConnections(db, provider).find(
        ({ id, authMethod, baseUrl }) =>
          baseUrl !== undefined && (authMethod === 'none' || selection.addedKeySaved?.(id)),
      )?.id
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
  const chosen = connectionId ?? unasked()
  const record = chosen === undefined ? null : enabledRecord(db, provider, chosen)
  if (!record) throw new ProviderConnectionUnavailable()
  return record
}

/** Update stored fields of an existing connection without changing its recorded bindings. */
export function updateProviderConnection(
  db: AppDatabase,
  input: UpdateProviderConnectionInput & { readonly baseUrl?: string; readonly sshHost?: string },
): ProviderConnection {
  const selected = enabledRecord(db, input.provider, input.connectionId)
  if (!selected) throw new ProviderConnectionUnavailable()
  const name = givenName(input.name)
  const description = input.description?.trim() || null
  if (!nameConnectionRow(db, selected, name, description, input.baseUrl, input.sshHost))
    throw nameTaken()
  return {
    ...selected,
    name,
    description,
    ...(input.baseUrl === undefined ? {} : { baseUrl: input.baseUrl }),
    ...(input.sshHost === undefined ? {} : { sshHost: input.sshHost }),
  }
}

const nameTaken = (): Error => new Error('A connection with this name already exists.')

function givenName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Give this connection a name.')
  return trimmed
}

/** A server's address as saved; another spelling is another server. */
export function givenHost(host: string): string {
  const trimmed = host.trim()
  if (!trimmed) throw new Error('Give this server an SSH host.')
  return trimmed
}

export function addProviderConnection(
  db: AppDatabase,
  input: {
    readonly provider: Provider
    readonly name: string
    readonly baseUrl?: string
    readonly noKey?: true
  },
): ProviderConnection {
  return addConnectionRecord(db, {
    ...input,
    method: input.noKey ? 'sign-in' : 'api-key',
  })
}

function addConnectionRecord(
  db: AppDatabase,
  input: {
    readonly provider: Provider
    readonly name: string
    readonly method: 'sign-in' | 'api-key'
    readonly baseUrl?: string
    readonly sshHost?: string
  },
): ProviderConnection {
  const id = randomUUID()
  const added = insertConnectionRow(db, {
    id,
    provider: input.provider,
    name: givenName(input.name),
    description: null,
    auth_method: input.method,
    credential_source: input.method === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    base_url: input.baseUrl ?? null,
    ssh_host: input.sshHost ?? null,
    enabled: 1,
    contract_version: 1,
  })
  if (!added) throw nameTaken()
  return enabledRecord(db, input.provider, id)!
}

/**
 * Add a server: a sign-in connection that runs on an SSH host. It signs in on that server, so this
 * Mac's own sign-in is not part of it. One removed on the same host comes back: its agents' memory,
 * saved methods and conversations are kept there under its id.
 */
export function addServerConnection(
  db: AppDatabase,
  input: { readonly provider: Provider; readonly name: string; readonly host: string },
): ProviderConnection {
  const host = givenHost(input.host)
  const removed = removedServerRow(db, input.provider, host)
  if (!removed) return addConnectionRecord(db, { ...input, method: 'sign-in', sshHost: host })
  if (!enableConnectionRow(db, removed.id, givenName(input.name))) throw nameTaken()
  return enabledRecord(db, input.provider, removed.id)!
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
 * unavailable until someone picks another: its row stays, disabled and renamed. A server's row
 * always stays, so that adding the server again finds what its agents kept there.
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
  if (selected.authMethod !== 'none') await keys.remove(provider, connectionId)
  const recorded = connectionIsRecorded(db, connectionId)
  if (connectionId === compatibilityConnectionId(provider, 'api-key')) {
    if (recorded) leaveTheBuiltInKey(db, selected)
    return
  }
  if (!recorded && selected.sshHost == null) {
    deleteConnectionRow(db, connectionId)
    return
  }
  underARemovedName(selected.name, (name) => disableConnectionRow(db, connectionId, name))
}
