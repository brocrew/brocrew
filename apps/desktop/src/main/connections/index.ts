import type { AuthState } from '@brobot2/runtime'
import type { PreparedConnection, ProviderSignIn } from '@brobot2/runtime/provider-module'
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
import { connectionKeys, type ConnectionKeys } from './keys'
import type { OwnedConnection } from './kind'
import { isSetUp, kindIdOf, kindViews, secretField, type RegisteredKind } from './kinds'
import {
  addProviderConnection,
  listProviderConnections,
  removeProviderConnection,
  updateProviderConnection,
} from './records'
import { whyNotAKey, type ApiKeys } from './secrets'

type SignInResult = Awaited<ProviderSignIn['completed']>

/** A sign-in in flight; the caller may cancel it. It ends in a {@link ConnectionStatus}. */
type SignInFlow = Omit<ProviderSignIn, 'completed'> & {
  completed: Promise<Omit<SignInResult, 'state'> & { state: ConnectionStatus }>
}

/** The public face of the connections layer. */
interface Connections {
  /**
   * Set-up connections with their status, and an added one that lost its key, as `absent`: the
   * panel re-keys or removes it; a picker leaves it out.
   */
  list(provider?: Provider): readonly ConnectionView[]
  /** What "Add connection" offers under a provider; each kind names its fields as data. */
  kinds(provider: Provider): readonly ConnectionKindView[]
  add(input: {
    provider: Provider
    kind: string
    name: string
    fields: Readonly<Record<string, string>>
  }): Promise<ConnectionView>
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
  /** The program's own sign-in, for a kind that has one. */
  signIn(id: string, signal?: AbortSignal): Promise<SignInFlow>
  check(id: string, signal?: AbortSignal): Promise<ConnectionStatus>
  /** The only thing a provider is given. Reads this connection's current key or sign-in, never another's. */
  prepare(id: string, profileId: string): Promise<PreparedConnection>
  /** A path to hand on (transcripts, delete, archive). Callers carry it; they never read credentials in it. */
  folder(id: string, profileId: string): string
}

export {
  claudeAuth,
  claudeHomeStrategy,
  claudeStartAtEachLaunch,
  prepareClaudeLaunch,
  type ClaudeAuthSeams,
  type ClaudeConnectionSeams,
  type ClaudeHomeSeams,
  type ClaudeRuntimeConnectionSeams,
} from './claude/by-connection'
export { claudeConnectionInputs, type ClaudeConnectionDesktopSeams } from './claude/desktop'
export {
  codexAuth,
  codexHomeStrategy,
  prepareCodexLaunch,
  type CodexAuthSeams,
  type CodexConnectionSeams,
  type CodexHomeSeams,
} from './codex/by-connection'
export { codexConnectionInputs, type CodexConnectionDesktopSeams } from './codex/desktop'
export { keyPolicies, loginReaders } from './kinds'
export type { ConnectionKeys } from './keys'
export type { KeyAnswer } from './key-refusals'
export { reachedByTheProgramLogin, runsOnAKeyOver } from './program-login'
export { weighedSignInCheck } from './sign-in-check'
export type { ProviderAuthOps } from './auth-operations'
export { claimedProgramLogin, type AdmittedSignIn, type ProgramLogin } from './sign-in-claims'
export { ownStandingOf, type SavedKeys, type OwnStanding } from './saved-key-standing'
export { codexStartOnTheFolder } from './codex/subscription'
export { ProviderConnectionUnavailable }
export {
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
  /** Where a profile's program folder is; makes nothing. */
  readonly folderOf: (provider: Provider, profileId: string) => string
  /** That folder, made and holding the provider's own settings. */
  readonly makeFolder: (provider: Provider, profileId: string) => Promise<string>
  /** Where a sign-in and its check run: the workspace's own settings folder. */
  readonly defaultProfile: string
  /** The clock a refusal is dated by. */
  readonly now?: () => number
}

/** A status says what can be done now, never whether a key or a sign-in is behind it. */
function statusOf(state: AuthState): ConnectionStatus {
  const {
    login: _login,
    loginBehindTheKey: _behind,
    notTheProgramLogin: _other,
    ...status
  } = state as AuthState & {
    login?: unknown
    loginBehindTheKey?: unknown
    notTheProgramLogin?: unknown
  }
  void _login
  void _behind
  void _other
  return status as ConnectionStatus
}

const NOT_CHECKED: ConnectionStatus = { state: 'unknown', reason: 'Not checked yet.' }
const NO_KEY: ConnectionStatus = { state: 'absent', reason: 'No key is saved.' }

/** The face, and what the door and composition ask of it beside the public members. */
export type ComposedConnections = Connections & {
  /** Whose program a connection starts. */
  providerOf(id: string): Provider
  /** Rises when the connection's key changes or its sign-in finishes; none named is the built-in key. */
  revision(provider: Provider, connectionId?: string): number
  readonly keys: ConnectionKeys
}

export function createConnections(inputs: ConnectionsInputs): ComposedConnections {
  const { db, apiKeys } = inputs
  const listed = (provider: Provider) => listProviderConnections(db, provider)
  const removeSaved = (provider: Provider, connectionId: string) =>
    removeProviderConnection(db, apiKeys, { provider, connectionId })
  const statuses = new Map<string, ConnectionStatus>()
  const signIns = new Map<string, number>()

  const revision = (
    provider: Provider,
    connectionId = compatibilityConnectionId(provider, 'api-key'),
  ) => apiKeys.revision(provider, connectionId) + (signIns.get(connectionId) ?? 0)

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
  })
  const statusNow = (record: ProviderConnection): ConnectionStatus => {
    const key = keyStatus(record)
    if (key?.unreadableReason !== undefined)
      return { state: 'unknown', reason: key.unreadableReason }
    if (key?.set === false) return NO_KEY
    return statuses.get(record.id) ?? NOT_CHECKED
  }
  const owned = (record: ProviderConnection, folder: string): OwnedConnection => ({
    record,
    folder,
    secret: () => apiKeys.read(record.provider, record.id),
  })
  const atWorkspace = async (record: ProviderConnection) =>
    owned(record, await inputs.makeFolder(record.provider, inputs.defaultProfile))

  const keys = connectionKeys({
    apiKeys,
    listed,
    add: (input) => addProviderConnection(db, input),
    remove: removeSaved,
    checkKey: (record) => kindOf(record).checkKey,
    revision,
    keyMoved: (connectionId) => statuses.delete(connectionId),
    ...(inputs.now === undefined ? {} : { now: inputs.now }),
  })
  const saveKey = async (record: ProviderConnection, key: string) => {
    const refused = await keys.keep(record, key)
    if (refused !== null) throw new Error(refused)
  }
  const statusOfCheckedKey = async (record: ProviderConnection): Promise<ConnectionStatus> => {
    if (apiKeys.status(record.provider, record.id).set === false) return NO_KEY
    const { said } = await keys.check(record.provider, record.id)
    return said.ok
      ? { state: 'usable', expiresAt: null }
      : { state: 'unknown', reason: said.reason }
  }
  const typedKey = (registered: RegisteredKind, fields: Readonly<Record<string, string>>) => {
    const name = secretField(registered.kind)
    return name === undefined ? undefined : fields[name]
  }

  return {
    revision,
    keys,
    providerOf: (id) => found(id).provider,
    list(provider) {
      return (provider === undefined ? providerSchema.options : [provider])
        .flatMap(listed)
        .filter((record) =>
          isSetUp(kindOf(record), record, () => apiKeys.status(record.provider, record.id).set),
        )
        .map(view)
    },
    kinds: (provider): readonly ConnectionKindView[] => kindViews(inputs.kinds, provider),
    async add({ provider, kind, name, fields }) {
      const registered = inputs.kinds.find(
        (one) => one.kind.id === kind && one.kind.provider === provider,
      )
      const key = registered && typedKey(registered, fields)
      // Only a key connection is added; a provider's one subscription is built in.
      if (!registered || key === undefined) throw new ProviderConnectionUnavailable()
      const added = await keys.add({ provider, name, key })
      if ('refused' in added) throw new Error(added.refused)
      return view(added.connection)
    },
    async update(id, change) {
      let record = found(id, change.provider)
      const registered = kindOf(record)
      const key = change.fields && typedKey(registered, change.fields)
      // A key that is not one is said before the name is written.
      const notAKey = key ? whyNotAKey(key) : null
      if (notAKey !== null) throw new Error(notAKey)
      if (change.name !== undefined || change.description !== undefined) {
        record = updateProviderConnection(db, {
          provider: record.provider,
          connectionId: id,
          name: change.name ?? record.name,
          description:
            change.description === undefined ? (record.description ?? null) : change.description,
        })
      }
      if (key) await saveKey(record, key)
      return view(record)
    },
    async remove(id, provider) {
      await removeSaved(found(id, provider).provider, id)
      statuses.delete(id)
      keys.refusals.forget(id)
    },
    async signIn(id, signal): Promise<SignInFlow> {
      const record = found(id)
      const { kind } = kindOf(record)
      if (!kind.signIn) throw new ProviderConnectionUnavailable()
      const flow = await kind.signIn(await atWorkspace(record), signal)
      return {
        ...flow,
        completed: flow.completed.then((result) => {
          const status = statusOf(result.state)
          statuses.set(id, status)
          signIns.set(id, (signIns.get(id) ?? 0) + 1)
          return { ...result, state: status }
        }),
      }
    },
    async check(id, signal) {
      const record = found(id)
      const { kind, checkKey } = kindOf(record)
      const asked = revision(record.provider, id)
      const status =
        secretField(kind) !== undefined && checkKey
          ? await statusOfCheckedKey(record)
          : statusOf((await kind.check(await atWorkspace(record), signal)) as AuthState)
      // An answer about a key replaced meanwhile is not kept against the new one.
      if (revision(record.provider, id) === asked) statuses.set(id, status)
      return status
    },
    async prepare(id, profileId): Promise<PreparedConnection> {
      const record = found(id)
      const { kind } = kindOf(record)
      // Read the revision first: a key changed while preparing is seen as changed afterwards.
      const at = revision(record.provider, id)
      // A key is read before any folder is made, so a refused launch makes nothing.
      const keyed = secretField(kind) !== undefined
      const early = keyed
        ? await kind.prepare(owned(record, inputs.folderOf(record.provider, profileId)))
        : undefined
      const folder = await inputs.makeFolder(record.provider, profileId)
      const start = keyed ? early : await kind.prepare(owned(record, folder))
      return { connectionId: id, revision: at, folder, start }
    },
    folder: (id, profileId) => inputs.folderOf(found(id).provider, profileId),
  }
}
