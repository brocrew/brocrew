import {
  compatibilityConnectionId,
  ProviderConnectionUnavailable,
  providerSchema,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type {
  ConnectionKindView,
  ConnectionStatus,
  ConnectionView,
} from '../../shared/connection-views'
import type {
  AddedProviderConnection,
  AddProviderConnectionInput,
} from '../../shared/provider-connection-edit'
import { connectionKeys, type ConnectionKeys } from './keys'
import { isSetUp, kindIdOf, kindViews, secretField, type RegisteredKind } from './kinds'
import {
  addProviderConnection,
  addServerConnection,
  givenHost,
  listProviderConnections,
  removeProviderConnection,
  updateProviderConnection,
} from './records'
import {
  connectionIsRecorded,
  removedServerHosts,
} from '../database/sqlite/workspace/provider-connection-rows'
import { whyNotAKey, type ApiKeys } from './secrets'

/** The public face of the connections layer. */
interface Connections {
  /**
   * Set-up connections with their status, and an added one that lost its key, as `absent`: the
   * panel re-keys or removes it; a picker leaves it out.
   */
  list(provider?: Provider): readonly ConnectionView[]
  /** What "Add connection" offers under a provider; each kind names its fields as data. */
  kinds(provider: Provider): readonly ConnectionKindView[]
  add(input: AddProviderConnectionInput): Promise<AddedProviderConnection>
  /** Adds a connection that runs on an SSH host. */
  addServer(input: {
    readonly provider: Provider
    readonly name: string
    readonly host: string
  }): ConnectionView
  update(
    id: string,
    change: {
      /** The provider the caller means; another's connection is unavailable. */
      provider?: Provider
      name?: string
      description?: string | null
      fields?: Readonly<Record<string, string>>
    },
  ): Promise<ConnectionView>
  remove(id: string, provider?: Provider): Promise<void>
  /** Whether a conversation or an agent is on it. */
  isRecorded(id: string): boolean
}

export {
  claudeAuth,
  claudeHomeStrategy,
  claudeStartAtEachLaunch,
  claudeConnectionLaunch,
  type ClaudeAuthSeams,
  type ClaudeConnectionSeams,
  type ClaudeHomeSeams,
  type ClaudeRuntimeConnectionSeams,
} from './claude/by-connection'
export { claudeConnectionInputs, type ClaudeConnectionDesktopSeams } from './claude/desktop'
export {
  codexAuth,
  codexHomeStrategy,
  codexConnectionLaunch,
  type CodexAuthSeams,
  type CodexConnectionSeams,
  type CodexHomeSeams,
} from './codex/by-connection'
export { codexConnectionInputs, type CodexConnectionDesktopSeams } from './codex/desktop'
export {
  opencodeAuth,
  opencodeConnectionInputs,
  opencodeHomeStrategy,
  opencodeConnectionLaunch,
} from './opencode/by-connection'
export { keyPolicies, kindIdOf, loginReaders } from './kinds'
export type { ConnectionKeys } from './keys'
export type { KeyAnswer } from './key-refusals'
export { reachedByTheProgramLogin, runsOnAKeyOver } from './program-login'
export { weighedSignInCheck } from './sign-in-check'
export type { ProviderAuthOps } from './auth-operations'
export { claimedProgramLogin, type AdmittedSignIn, type ProgramLogin } from './sign-in-claims'
export { ownStandingOf, type SavedKeys, type OwnStanding } from './saved-key-standing'
export { aServerRuntime, type ServerLink, type ServerLook } from './server-link'
export { codexStartOnTheFolder } from './codex/subscription'
export { codexSignInAsRead } from './codex/api-key'
export { ProviderConnectionUnavailable }
export {
  anotherConnectionToServer,
  keyConnectionIds,
  listProviderConnections,
  removedProviderConnection,
  resolveProviderConnection,
} from './records'

export type {
  HomeAuthOperations,
  ProviderAccess,
  ProviderAccesses,
  ProviderConnectionOperations,
} from './access'
export { ApiKeys } from './secrets'
export { deriveProviderHome, homePathsForProvider } from './homes'
export { unrecordedRanOn, type Unrecorded } from './unrecorded'
export { registeredKinds } from './kinds'

/** What composition gives the face. */
export interface ConnectionsInputs {
  readonly kinds: readonly RegisteredKind[]
  /** The saved connections. */
  readonly db: Parameters<typeof listProviderConnections>[0]
  /** Each connection's own key. */
  readonly apiKeys: ApiKeys
  /** The clock a refusal is dated by. */
  readonly now?: () => number
}

const NOT_CHECKED: ConnectionStatus = { state: 'unknown', reason: 'Not checked yet.' }
const NO_KEY: ConnectionStatus = { state: 'absent', reason: 'No key is saved.' }

/** The face, and what the door and composition ask of it beside the public members. */
export type ComposedConnections = Connections & {
  /** Rises when the connection's key changes; none named is the built-in key. */
  revision(provider: Provider, connectionId?: string): number
  readonly keys: ConnectionKeys
}

export function createConnections(inputs: ConnectionsInputs): ComposedConnections {
  const { db, apiKeys } = inputs
  const listed = (provider: Provider) => listProviderConnections(db, provider)
  const removeSaved = (provider: Provider, connectionId: string) =>
    removeProviderConnection(db, apiKeys, { provider, connectionId })

  const revision = (
    provider: Provider,
    connectionId = compatibilityConnectionId(provider, 'api-key'),
  ) => apiKeys.revision(provider, connectionId)

  const kindOf = (record: ProviderConnection): RegisteredKind => {
    const id = kindIdOf(record)
    const registered = inputs.kinds.find(({ kind }) => kind.id === id)
    if (!registered) throw new ProviderConnectionUnavailable()
    return registered
  }
  const found = (id: string, meant?: Provider): ProviderConnection => {
    for (const provider of meant === undefined ? providerSchema.options : [meant]) {
      const record = listed(provider).find((one) => one.id === id)
      if (record) return record
    }
    throw new ProviderConnectionUnavailable()
  }
  /** The key store's word on this connection's key; nothing for a kind that keeps none. */
  const keyStatus = (record: ProviderConnection) =>
    secretField(kindOf(record).kind) === undefined
      ? undefined
      : apiKeys.status(record.provider, record.id)
  const savedAt = (record: ProviderConnection) => {
    const setAt = keyStatus(record)?.setAt
    return setAt === undefined || setAt === null ? {} : { savedAt: setAt }
  }
  const view = (record: ProviderConnection): ConnectionView => ({
    ...savedAt(record),
    id: record.id,
    provider: record.provider,
    kind: kindIdOf(record),
    name: record.name,
    ...(record.description === undefined ? {} : { description: record.description }),
    status: statusNow(record),
    ...(record.baseUrl === undefined ? {} : { fields: { baseUrl: record.baseUrl } }),
    ...(record.sshHost == null ? {} : { host: record.sshHost }),
  })
  const statusNow = (record: ProviderConnection): ConnectionStatus => {
    const key = keyStatus(record)
    if (key?.unreadableReason !== undefined)
      return { state: 'unknown', reason: key.unreadableReason }
    if (key?.set === false) return NO_KEY
    return NOT_CHECKED
  }
  const keys = connectionKeys({
    apiKeys,
    listed,
    add: (input) => addProviderConnection(db, input),
    remove: removeSaved,
    checkKey: (record) => kindOf(record).checkKey,
    revision,
    ...(inputs.now === undefined ? {} : { now: inputs.now }),
  })
  const saveKey = async (record: ProviderConnection, key: string) => {
    const refused = await keys.keep(record, key)
    if (refused !== null) throw new Error(refused)
  }
  const typedKey = (registered: RegisteredKind, fields: Readonly<Record<string, string>>) => {
    const name = secretField(registered.kind)
    return name === undefined ? undefined : fields[name]
  }

  return {
    revision,
    keys,
    list(provider) {
      return (provider === undefined ? providerSchema.options : [provider])
        .flatMap(listed)
        .filter((record) =>
          isSetUp(kindOf(record), record, () => apiKeys.status(record.provider, record.id).set),
        )
        .map(view)
    },
    kinds: (provider): readonly ConnectionKindView[] => {
      const suggestions = removedServerHosts(db, provider)
      return kindViews(inputs.kinds, provider).map((kind) => ({
        ...kind,
        fields: kind.fields.map((field) =>
          field.name === 'host' && suggestions.length > 0 ? { ...field, suggestions } : field,
        ),
      }))
    },
    async add(input) {
      const { provider, name, kindId, fields } = input
      const registered = inputs.kinds.find(
        ({ kind }) => kind.provider === provider && kind.id === kindId,
      )
      const modelUrl = registered?.kind.modelUrl
      if (!registered || (!modelUrl && secretField(registered.kind) === undefined))
        throw new ProviderConnectionUnavailable()
      const baseUrl = modelUrl?.(fields.baseUrl ?? '')
      if (secretField(registered.kind) !== undefined)
        return keys.add({ provider, name, key: typedKey(registered, fields) ?? '', baseUrl })
      return { connection: addProviderConnection(db, { provider, name, baseUrl, noKey: true }) }
    },
    addServer: (input) => view(addServerConnection(db, input)),
    async update(id, change) {
      let record = found(id, change.provider)
      const registered = kindOf(record)
      const baseUrl =
        change.fields?.baseUrl === undefined
          ? undefined
          : registered.kind.modelUrl?.(change.fields.baseUrl)
      const endpointChanged = baseUrl !== undefined && baseUrl !== record.baseUrl
      const typedHost = record.sshHost == null ? undefined : change.fields?.host
      const sshHost = typedHost === undefined ? undefined : givenHost(typedHost)
      const key = change.fields && typedKey(registered, change.fields)
      // A key that is not one is said before the name is written.
      const notAKey = key ? whyNotAKey(key) : null
      if (notAKey !== null) throw new Error(notAKey)
      if (
        change.name !== undefined ||
        change.description !== undefined ||
        endpointChanged ||
        sshHost !== undefined
      ) {
        record = updateProviderConnection(db, {
          provider: record.provider,
          connectionId: id,
          name: change.name ?? record.name,
          description:
            change.description === undefined ? (record.description ?? null) : change.description,
          ...(baseUrl === undefined ? {} : { baseUrl }),
          ...(sshHost === undefined ? {} : { sshHost }),
        })
      }
      if (endpointChanged) {
        apiKeys.recordChanged(id)
        keys.refusals.forget(id)
      }
      if (key) await saveKey(record, key)
      return view(record)
    },
    isRecorded: (id) => connectionIsRecorded(db, id),
    async remove(id, provider) {
      await removeSaved(found(id, provider).provider, id)
      keys.refusals.forget(id)
    },
  }
}
