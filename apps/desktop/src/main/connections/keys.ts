import {
  compatibilityConnectionId,
  hasProgramSignIn,
  ProviderConnectionUnavailable,
  providerDescriptor,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { ApiKeyCheck, ApiKeyStatus } from '../../shared/runtime-ipc'
import { KeyRefusals } from './key-refusals'
import { keyPolicies, type RegisteredKind } from './kinds'
import { ApiKeyUnreadableError, whyNotAKey, type ApiKeys } from './secrets'

/** Where a key command left the connection it meant. */
interface KeyChanged {
  readonly connectionId: string
  readonly status: ApiKeyStatus
  /** Words to act on, when the key was not kept. */
  readonly refused?: string
  /** What ran on it moved to another row, so the saved connections changed. */
  readonly movedItsRecords?: true
}

/**
 * The key commands. A connection left out is the provider's built-in key one. ⛔ Nothing here
 * answers a key.
 */
export interface ConnectionKeys {
  /** The saved key as last read, opening nothing; none named is the built-in key. */
  saved(provider: Provider, connectionId?: string): ApiKeyStatus
  /** The connection a key command that names none is about. */
  connectionFor(provider: Provider, connectionId?: string): string
  /** Rises when that saved key changes in this run. */
  revision(provider: Provider, connectionId?: string): number
  /** What turns and checks have said against saved keys. */
  readonly refusals: KeyRefusals
  /** Where the saved key stands, with what was refused of it. */
  status(provider: Provider, connectionId?: string): Promise<ApiKeyStatus>
  set(provider: Provider, key: string, connectionId?: string): Promise<KeyChanged>
  /**
   * Removes the key and keeps the connection. The first key's row is for the next key, so what ran
   * on it moves off it.
   */
  forget(provider: Provider, connectionId?: string): Promise<KeyChanged>
  /** A new key connection with its key; a key that is not kept leaves no connection behind. */
  add(input: {
    provider: Provider
    name: string
    key: string
    baseUrl?: string
  }): Promise<{ readonly connection: ProviderConnection } | { readonly refused: string }>
  /**
   * Asks the provider about the saved key, only when a person presses the check. `changed` says
   * whether what is held against the key changed with the answer.
   */
  check(
    provider: Provider,
    connectionId?: string,
  ): Promise<{ readonly said: ApiKeyCheck; readonly changed: boolean }>
}

/** What the key commands read and write. */
export interface ConnectionKeysInputs {
  /** Each connection's own key. */
  readonly apiKeys: Pick<
    ApiKeys,
    'status' | 'refreshStatus' | 'current' | 'set' | 'remove' | 'revision'
  >
  /** The saved connections of a provider. */
  listed(provider: Provider): readonly ProviderConnection[]
  add(input: { provider: Provider; name: string; baseUrl?: string }): ProviderConnection
  remove(provider: Provider, connectionId: string): Promise<void>
  /** How the provider is asked about a saved key of this connection's kind. */
  checkKey(record: ProviderConnection): RegisteredKind['checkKey']
  revision(provider: Provider, connectionId: string): number
  /** The clock a refusal is dated by. */
  readonly now?: () => number
}

export function connectionKeys(inputs: ConnectionKeysInputs): ConnectionKeys & {
  /** Keeps the key, or says why not; what was said of the old one goes with it. */
  keep(record: ProviderConnection, key: string): Promise<string | null>
} {
  const { apiKeys, listed } = inputs
  const refusals = new KeyRefusals()
  const now = inputs.now ?? Date.now
  /** Keeps the key, or says why not; what was said of the old one goes with it. */
  const keepKey = async (record: ProviderConnection, key: string) => {
    const refused = await apiKeys.set(record.provider, key, record.id)
    if (refused !== null) return refused
    refusals.forget(record.id)
    return null
  }
  const keyed = (provider: Provider, connectionId: string | undefined): ProviderConnection => {
    const id = connectionId ?? compatibilityConnectionId(provider, 'api-key')
    const record = listed(provider).find((one) => one.id === id)
    if (!record) throw new ProviderConnectionUnavailable()
    if (record.authMethod !== 'api-key') throw new Error('This connection takes no key.')
    return record
  }
  const keyStands = async (record: ProviderConnection): Promise<ApiKeyStatus> => {
    const status = await apiKeys.refreshStatus(record.provider, record.id)
    if (!status.set) return status
    const held = refusals.against(record.id, status.setAt)
    const said = held.rejected ? { ...status, rejected: true as const } : status
    if (held.unpaidAt === undefined) return said
    const aLoginRunsWithoutIt = keyPolicies[record.provider]?.loginRunsWithoutAKey() ?? false
    return { ...said, refusedForBilling: { at: held.unpaidAt, aLoginRunsWithoutIt } }
  }
  const changed = async (record: ProviderConnection, refused?: string): Promise<KeyChanged> => ({
    connectionId: record.id,
    status: await keyStands(record),
    ...(refused === undefined ? {} : { refused }),
  })

  /** Asks the provider about this connection's own saved key, and keeps what it says of the account. */
  const checkSavedKey = async (record: ProviderConnection) => {
    const { provider, id } = record
    const checkKey = inputs.checkKey(record)
    const unasked = (reason: string) => ({ said: { ok: false, reason }, changed: false }) as const
    if (!checkKey) return unasked('This kind of connection has no key check.')
    const asked = inputs.revision(provider, id)
    let current: Awaited<ReturnType<ApiKeys['current']>>
    try {
      current = await apiKeys.current(provider, id)
    } catch (error) {
      if (!(error instanceof ApiKeyUnreadableError)) throw error
      return unasked(error.message)
    }
    if (current === null) {
      const card = providerDescriptor(provider).displayName
      return unasked(
        `No API key is saved for ${card}. Save one under “API key” on the ${card} card first.`,
      )
    }
    const said = await checkKey(current.key, record)
    const { setAt } = await apiKeys.refreshStatus(provider, id)
    // An answer about a key replaced meanwhile says nothing of the new one.
    const stale = inputs.revision(provider, id) !== asked || setAt !== current.setAt
    if (stale || setAt === null) return { said, changed: false }
    const answer = said.ok
      ? said.answeredARequest === true
        ? 'worked'
        : undefined
      : said.cannotPay === true
        ? 'unpaid'
        : said.rejected === true
          ? 'rejected'
          : undefined
    // A check that only listed the models still shows the provider takes the key.
    const changed =
      answer === undefined
        ? said.ok && refusals.accepted(id)
        : refusals.note(id, setAt, answer, now())
    return { said, changed }
  }

  return {
    keep: keepKey,
    connectionFor: (provider, connectionId) =>
      connectionId ?? compatibilityConnectionId(provider, 'api-key'),
    saved: (provider, connectionId) => apiKeys.status(provider, connectionId),
    revision: (provider, connectionId) => apiKeys.revision(provider, connectionId),
    refusals,
    status: async (provider, connectionId) =>
      connectionId === undefined && !hasProgramSignIn(provider)
        ? { provider, set: false, setAt: null, inUse: false }
        : keyStands(keyed(provider, connectionId)),
    async set(provider, key, connectionId) {
      const record = keyed(provider, connectionId)
      return changed(record, (await keepKey(record, key)) ?? undefined)
    },
    async forget(provider, connectionId) {
      const record = keyed(provider, connectionId)
      const first = record.id === compatibilityConnectionId(provider, 'api-key')
      if (first) await inputs.remove(provider, record.id)
      else await apiKeys.remove(provider, record.id)
      refusals.forget(record.id)
      const left = await changed(record)
      return first ? { ...left, movedItsRecords: true } : left
    },
    async add({ key, ...input }) {
      const why = whyNotAKey(key)
      if (why !== null) return { refused: why }
      const record = inputs.add(input)
      const refused = await keepKey(record, key)
      if (refused === null) return { connection: record }
      await inputs.remove(record.provider, record.id)
      return { refused }
    },
    check: async (provider, connectionId) => checkSavedKey(keyed(provider, connectionId)),
  }
}
