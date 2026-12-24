import { join } from 'node:path'
import type { AgentRuntime } from '@brobot2/runtime'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { connectionKeys, type ConnectionKeys } from '../../src/main/connections/keys'
import type { ApiKeys } from '../../src/main/connections/secrets'
import { kindIdOf } from '../../src/main/connections/kinds'
import { offersFixture } from '../../look/fixtures/connection-reads'
import type { ApiKeyCheck, ApiKeyStatus } from '../../src/shared/runtime-ipc'
import { reachedByTheProgramLogin } from '../../src/main/connections/program-login'
import { ownStandingOf, type SavedKeys } from '../../src/main/connections/saved-key-standing'
import { unrecordedRanOn } from '../../src/main/connections/unrecorded'
import {
  compatibilityConnectionId,
  ProviderConnectionUnavailable,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { UpdateProviderConnectionInput } from '../../src/shared/provider-connection-edit'
import type { ServerLink } from '../../src/main/connections/server-link'
import {
  doorOverModules,
  preparedOnARenewedLogin,
  programLoginOver,
  type DoorOfTheHost,
  type ProviderAuthOps,
  type HostDoor,
} from '../../src/main/providers/index'
import type { RuntimeHostDeps } from '../../src/main/runtime/runtime-host'
import { withAgentLaunch, type AgentDoor, type AgentFolderOps } from '../../src/main/agent-launch'

/** A built-in sign-in record, as a test's saved connection. */
export function aSignInRecord(provider: Provider): ProviderConnection {
  return {
    id: compatibilityConnectionId(provider, 'sign-in'),
    provider,
    name: 'subscription',
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  }
}

/** As the real door answers: a named record's way, else the built-in id's, else nothing known. */
function keyed(records: readonly ProviderConnection[], connectionId: string): boolean | undefined {
  const record = records.find((one) => one.id === connectionId)
  if (record) return record.authMethod === 'api-key'
  for (const provider of ['claude', 'codex'] as const)
    for (const method of ['sign-in', 'api-key'] as const)
      if (connectionId === compatibilityConnectionId(provider, method)) return method === 'api-key'
  return undefined
}

/** The provider's one kind that signs in, as the real face lists it. */
const aSignInKind: DoorOfTheHost['connections']['kinds'] = (provider) => [
  {
    id: `${provider}-subscription`,
    label: 'Subscription',
    fields: [],
    signIn: true,
    connectionId: compatibilityConnectionId(provider, 'sign-in'),
    ...offersFixture(false),
  },
]

const notInThisTest = (what: string) => (): never => {
  throw new Error(`This test's door has no ${what}`)
}

/** The saved keys a test gives: only what it is about. */
export type TestKeys = Pick<ApiKeys, 'status'> & {
  refreshStatus?: ApiKeys['refreshStatus']
  current?: ApiKeys['current']
  remove?(provider: Provider, connectionId?: string): boolean | Promise<boolean>
  revision?(provider: Provider, connectionId?: string): number
  set?(
    provider: Provider,
    key: string,
    connectionId?: string,
  ): string | null | Promise<string | null>
  read?(provider: Provider, connectionId?: string): string | null | Promise<string | null>
}

/** The pieces a host test gives for the key commands. */
export interface KeyPieces {
  apiKeys?: TestKeys
  askTheProvider?(provider: Provider, key: string): Promise<ApiKeyCheck>
  addConnection?(input: { provider: Provider; name: string }): ProviderConnection
  removeConnection?(input: { provider: Provider; connectionId: string }): Promise<void>
}

const noKey = (provider: Provider): ApiKeyStatus => ({
  provider,
  set: false,
  setAt: null,
  inUse: false,
})

/** The app's own key commands over a test's pieces. */
export function keysOver(
  recorded: () => readonly ProviderConnection[],
  pieces: KeyPieces,
  now?: () => number,
): ConnectionKeys {
  const keys = () => pieces.apiKeys
  const status = (provider: Provider, id?: string) =>
    keys()?.status(provider, id) ?? noKey(provider)
  const refreshStatus = async (provider: Provider, id?: string) =>
    (await keys()?.refreshStatus?.(provider, id)) ?? status(provider, id)
  return connectionKeys({
    apiKeys: {
      status,
      refreshStatus,
      current: async (provider, id) => {
        if (keys()?.current) return keys()!.current!(provider, id)
        const key = (await keys()?.read?.(provider, id)) ?? null
        return key === null ? null : { key, setAt: (await refreshStatus(provider, id)).setAt }
      },
      revision: (provider, id) => keys()?.revision?.(provider, id) ?? 0,
      set: async (provider, key, id) =>
        keys()?.set ? keys()!.set!(provider, key, id) : notInThisTest('key store')(),
      remove: async (provider, id) => (await keys()?.remove?.(provider, id)) ?? false,
    },
    // The built-in key connection is always there, named by the test's records or not.
    listed: (provider) => {
      const saved = recorded().filter((one) => one.provider === provider)
      const id = compatibilityConnectionId(provider, 'api-key')
      return saved.some((one) => one.id === id)
        ? saved
        : [...saved, { ...aSignInRecord(provider), id, authMethod: 'api-key' }]
    },
    add: (input) => (pieces.addConnection ?? notInThisTest('add'))(input),
    // A test with no records to move only drops the key.
    remove: async (provider, connectionId) => {
      if (pieces.removeConnection) await pieces.removeConnection({ provider, connectionId })
      else await keys()?.remove?.(provider, connectionId)
    },
    checkKey: (record) =>
      pieces.askTheProvider && ((key) => pieces.askTheProvider!(record.provider, key)),
    revision: (provider, id) => keys()?.revision?.(provider, id) ?? 0,
    ...(now === undefined ? {} : { now }),
  })
}

/** A door's own standing over the keys a test gives, as the real door answers. */
export function ownStandingOver(
  door: Pick<HostDoor, 'recorded' | 'keys'>,
  keys: SavedKeys | undefined,
): HostDoor['ownStanding'] {
  return (connectionId) => {
    if (!keyed(door.recorded(), connectionId)) return null
    const provider =
      door.recorded().find((one) => one.id === connectionId)?.provider ??
      (connectionId.startsWith('codex') ? 'codex' : 'claude')
    return ownStandingOf(
      { id: connectionId, provider, authMethod: 'api-key' },
      keys,
      door.keys.refusals,
    )
  }
}

/**
 * Build every test door with this and its overrides, never a HostDoor literal, so a member added to
 * the door breaks no test.
 *
 * A door over the records a test names, with a fake runtime for every launch and a folder per
 * profile and provider under `root`. A test overrides what it is about.
 */
export function aDoor(
  root: () => string,
  records: readonly ProviderConnection[] = [aSignInRecord('claude'), aSignInRecord('codex')],
  overrides: Partial<HostDoor> = {},
): HostDoor {
  const saved = (connectionId: string): ProviderConnection => {
    const record = records.find((one) => one.id === connectionId)
    if (!record) throw new ProviderConnectionUnavailable('The selected connection is unavailable')
    return record
  }
  const folder = (connectionId: string, profileId: string) =>
    join(root(), 'provider-homes', profileId, saved(connectionId).provider)
  const commands = keysOver(() => records, {})
  const door: HostDoor = {
    chosen: (provider, recorded) => {
      const record = saved(recorded ?? compatibilityConnectionId(provider, 'sign-in'))
      if (record.provider !== provider) {
        throw new ProviderConnectionUnavailable('The selected connection is unavailable')
      }
      return record
    },
    removed: () => undefined,
    runsOnTheProgramLogin: (provider, connectionId) =>
      connectionId === undefined
        ? !commands.saved(provider).set
        : keyed(records, connectionId) !== true,
    recorded: () => records,
    kindOf: kindIdOf,
    reachedByTheProgramLogin: (provider) =>
      reachedByTheProgramLogin(records.filter((one) => one.provider === provider)),
    keys: commands,
    ownStanding: (connectionId) => ownStandingOver(door, undefined)(connectionId),
    lastServerStanding: () => undefined,
    unrecorded: (provider) => ({ connectionId: compatibilityConnectionId(provider, 'sign-in') }),
    launch: async (connectionId, profileId) => ({
      runtime: new FakeRuntime(saved(connectionId).provider),
      folder: folder(connectionId, profileId),
      revision: 0,
    }),
    connections: {
      list: () => [],
      kinds: aSignInKind,
      add: notInThisTest('add'),
      update: notInThisTest('update'),
      remove: notInThisTest('remove'),
      addServer: notInThisTest('addServer'),
    },
    ...overrides,
  }
  return door
}

/**
 * The product's door over the records a test names and a fake link to their servers, with no
 * provider's own sign-in behind it: what a server connection says comes from the link alone.
 */
export function aDoorOverServers(
  link: ServerLink | undefined,
  records: readonly ProviderConnection[],
  root: () => string = () => '',
  connections: Partial<DoorOfTheHost['connections']> = {},
  removed: DoorOfTheHost['removed'] = () => undefined,
  isRecorded: (connectionId: string) => boolean = () => true,
): DoorOfTheHost {
  const access = Object.fromEntries(
    (['claude', 'codex', 'opencode'] as const).map((provider: Provider) => [
      provider,
      {
        auth: {},
        connections: {
          list: () => records.filter((one) => one.provider === provider),
          resolve: (id?: string | null) => records.find((one) => one.id === id)!,
        },
      },
    ]),
  )
  const base = aDoor(root, records)
  return doorOverModules(
    access as never,
    { ...base.connections, ...connections, isRecorded, keys: base.keys },
    removed,
    () => 0,
    { status: (provider) => ({ provider, set: false, setAt: null, inUse: false }) },
    link,
  )
}

/**
 * A test's door as the host takes it: one that already starts agents, or the product's over it with
 * the folder work found beside the host's dependencies. A test whose host starts none gives none.
 */
export function agentDoorFor(
  door: DoorOfTheHost | AgentDoor,
  folders: Partial<AgentFolderOps>,
): AgentDoor {
  return 'launchAgent' in door ? door : withAgentLaunch(door, folders as AgentFolderOps)
}

/** The separate pieces an older host test gives in place of a door. */
export interface DoorPieces extends KeyPieces {
  providerAuth?: ProviderAuthOps
  loginRenewal?: (provider: Provider) => LoginRenewalOperations | undefined
  updateConnectionMetadata?(input: UpdateProviderConnectionInput): ProviderConnection
  createRuntime?(provider: Provider): AgentRuntime
  prepareProviderHome?(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): string | Promise<string>
  connectionFor?: DoorOfTheHost['chosen']
  removedConnection?: DoorOfTheHost['removed']
  listConnections?: DoorOfTheHost['recorded']
  prepareProviderLaunch?: (
    provider: Provider,
    profileId: string,
    connection?: ProviderConnection,
  ) => Promise<{ readonly home: string; readonly runtime: AgentRuntime }>
}

/**
 * Host dependencies with those pieces behind a door. A door already given stays, unless
 * `connectionFor` asks for one of these; without it, connections are chosen as {@link aDoor} does.
 */
export function withADoor(
  deps: Omit<RuntimeHostDeps, 'door'> &
    Partial<AgentFolderOps> & { door?: DoorOfTheHost | AgentDoor } & DoorPieces,
): RuntimeHostDeps & AgentFolderOps {
  const {
    connectionFor: asked,
    removedConnection,
    listConnections,
    prepareProviderLaunch,
    door: given,
    loginRenewal,
    apiKeys,
    askTheProvider,
    addConnection,
    removeConnection,
    updateConnectionMetadata,
    providerAuth,
    ...host
  } = deps
  /** The folder work stays as it came in, for a test that passes these on to a host of its own. */
  const withIts = (door: AgentDoor) => ({ ...host, door }) as RuntimeHostDeps & AgentFolderOps
  const programLogin =
    providerAuth === undefined ? {} : { programLogin: programLoginOver(providerAuth) }
  if (asked === undefined && given !== undefined)
    return withIts(agentDoorFor({ ...given, ...programLogin }, host))
  const connectionFor: DoorOfTheHost['chosen'] =
    asked ??
    ((provider, recorded) => aDoor(() => '', listConnections?.()).chosen(provider, recorded))
  const chosen = new Map<string, ProviderConnection>()
  const commands = keysOver(
    // The records the test lists, and any the host has chosen since.
    () => [...chosen.values(), ...(listConnections?.() ?? [])],
    {
      ...(apiKeys === undefined ? {} : { apiKeys }),
      ...(askTheProvider === undefined ? {} : { askTheProvider }),
      ...(addConnection === undefined ? {} : { addConnection }),
      ...(removeConnection === undefined ? {} : { removeConnection }),
    },
    host.now,
  )
  const runsOnAKey = (connectionId: string): boolean | undefined =>
    keyed([...chosen.values(), ...(listConnections?.() ?? [])], connectionId)
  const door: DoorOfTheHost = {
    ownStanding: ownStandingOver(
      { recorded: () => listConnections?.() ?? [], keys: commands },
      apiKeys,
    ),
    lastServerStanding: () => undefined,
    keys: commands,
    connections: {
      list: () => [],
      kinds: aSignInKind,
      add: (input) =>
        commands.add({
          provider: input.provider,
          name: input.name,
          key: input.fields.key ?? '',
        }),
      update: async (connectionId, change) => {
        const provider = change.provider!
        const changed = (updateConnectionMetadata ?? notInThisTest('update'))({
          provider,
          connectionId,
          name: change.name!,
          description: change.description ?? null,
        })
        return {
          ...changed,
          kind: changed.authMethod,
          status: { state: 'unknown', reason: 'Not checked yet.' },
        }
      },
      addServer: notInThisTest('addServer'),
      remove: async (connectionId, meant) => {
        const provider = meant!
        await (removeConnection ?? notInThisTest('remove'))({ provider, connectionId })
      },
    },
    unrecorded: (provider) =>
      unrecordedRanOn(
        provider,
        (id) => (id === undefined ? connectionFor(provider) : connectionFor(provider, id)),
        apiKeys?.status(provider).setAt ?? null,
      ),
    chosen: (provider, recorded) => {
      // An omitted choice stays omitted: a test asserts how it was asked.
      const record =
        recorded === undefined ? connectionFor(provider) : connectionFor(provider, recorded)
      chosen.set(record.id, record)
      return record
    },
    removed: (provider, id) => removedConnection?.(provider, id),
    recorded: () => listConnections?.() ?? [],
    kindOf: kindIdOf,
    reachedByTheProgramLogin: (provider) =>
      reachedByTheProgramLogin(
        [aSignInRecord(provider), ...chosen.values(), ...(listConnections?.() ?? [])].filter(
          (one) => one.provider === provider,
        ),
      ),
    runsOnTheProgramLogin: (provider, connectionId) =>
      connectionId === undefined
        ? !commands.saved(provider).set
        : runsOnAKey(connectionId) !== true,
    ...programLogin,
    launch: async (connectionId, profileId, owned) => {
      const record = chosen.get(connectionId)!
      const renewal = record.authMethod === 'api-key' ? undefined : loginRenewal?.(record.provider)
      let runtime: AgentRuntime | undefined
      const { home, loginRenewed } = await preparedOnARenewedLogin(
        renewal,
        async () => {
          if (prepareProviderLaunch !== undefined) {
            const launch = await prepareProviderLaunch(record.provider, profileId, record)
            runtime = launch.runtime
            return launch.home
          }
          const folder = await host.prepareProviderHome!(record.provider, profileId)
          runtime = host.createRuntime!(record.provider)
          return folder
        },
        owned,
      )
      return { runtime: runtime!, folder: home, revision: 0, loginRenewed, renewal }
    },
  }
  return withIts(agentDoorFor(door, host))
}
