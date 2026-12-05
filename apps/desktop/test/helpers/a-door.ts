import { join } from 'node:path'
import type { AgentRuntime } from '@brobot2/runtime'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { KeyRefusals } from '../../src/main/connections/key-refusals'
import { reachedByTheProgramLogin } from '../../src/main/connections/program-login'
import { ownStandingOf, type SavedKeys } from '../../src/main/connections/saved-key-standing'
import { unrecordedRanOn } from '../../src/main/connections/unrecorded'
import { compatibilityConnectionId, type Provider, type ProviderConnection } from '@brobot2/shared'
import {
  preparedOnARenewedLogin,
  type DoorOfTheHost,
  type HostDoor,
} from '../../src/main/providers/index'
import type { RuntimeHostDeps } from '../../src/main/runtime/runtime-host'

/** A built-in sign-in record, as a test's saved connection. */
function aSignInRecord(provider: Provider): ProviderConnection {
  return {
    id: compatibilityConnectionId(provider, 'sign-in'),
    provider,
    name: 'subscription',
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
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
  },
]

const notInThisTest = (what: string) => (): never => {
  throw new Error(`This test's door has no ${what}`)
}

/** A door's own standing over the keys a test gives, as the real door answers. */
export function ownStandingOver(
  door: Pick<HostDoor, 'recorded' | 'runsOnAKey' | 'keyRefusals'>,
  keys: SavedKeys | undefined,
): HostDoor['ownStanding'] {
  return async (connectionId) => {
    if (!door.runsOnAKey(connectionId)) return null
    const provider =
      door.recorded().find((one) => one.id === connectionId)?.provider ??
      (connectionId.startsWith('codex') ? 'codex' : 'claude')
    return ownStandingOf(
      { id: connectionId, provider, authMethod: 'api-key' },
      keys,
      door.keyRefusals,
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
    if (!record) throw new Error('The selected connection is unavailable')
    return record
  }
  const folder = (connectionId: string, profileId: string) =>
    join(root(), 'provider-homes', profileId, saved(connectionId).provider)
  const door: HostDoor = {
    chosen: (provider, recorded) => {
      const record = saved(recorded ?? compatibilityConnectionId(provider, 'sign-in'))
      if (record.provider !== provider) throw new Error('The selected connection is unavailable')
      return record
    },
    removed: () => undefined,
    runsOnAKey: (connectionId) => keyed(records, connectionId),
    recorded: () => records,
    reachedByTheProgramLogin: (provider) =>
      reachedByTheProgramLogin(records.filter((one) => one.provider === provider)),
    keyRefusals: new KeyRefusals(),
    ownStanding: (connectionId) => ownStandingOver(door, undefined)(connectionId),
    unrecorded: (provider) => ({ connectionId: compatibilityConnectionId(provider, 'sign-in') }),
    launch: async (connectionId, profileId) => ({
      runtime: new FakeRuntime(saved(connectionId).provider),
      folder: folder(connectionId, profileId),
      revision: 0,
    }),
    folder,
    connections: {
      list: notInThisTest('connection list'),
      kinds: aSignInKind,
      add: notInThisTest('add'),
      update: notInThisTest('update'),
      remove: notInThisTest('remove'),
      signIn: notInThisTest('sign-in'),
      check: notInThisTest('check'),
    },
    ...overrides,
  }
  return door
}

/** The separate pieces an older host test gives in place of a door. */
export interface DoorPieces {
  loginRenewal?: (provider: Provider) => LoginRenewalOperations | undefined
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
  deps: Omit<RuntimeHostDeps, 'door'> & { door?: RuntimeHostDeps['door'] } & DoorPieces,
): RuntimeHostDeps {
  const {
    connectionFor: asked,
    removedConnection,
    listConnections,
    prepareProviderLaunch,
    door: given,
    loginRenewal,
    ...host
  } = deps
  if (asked === undefined && given !== undefined) return { ...host, door: given }
  const connectionFor: DoorOfTheHost['chosen'] =
    asked ??
    ((provider, recorded) => aDoor(() => '', listConnections?.()).chosen(provider, recorded))
  const chosen = new Map<string, ProviderConnection>()
  const keyRefusals = new KeyRefusals()
  const runsOnAKey = (connectionId: string): boolean | undefined =>
    keyed([...chosen.values(), ...(listConnections?.() ?? [])], connectionId)
  return {
    ...host,
    door: {
      ownStanding: ownStandingOver(
        { recorded: () => listConnections?.() ?? [], runsOnAKey, keyRefusals },
        host.apiKeys,
      ),
      connections: { list: () => [], kinds: aSignInKind },
      unrecorded: (provider) =>
        unrecordedRanOn(
          provider,
          (id) => (id === undefined ? connectionFor(provider) : connectionFor(provider, id)),
          host.apiKeys?.status(provider).setAt ?? null,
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
      reachedByTheProgramLogin: (provider) =>
        reachedByTheProgramLogin(
          [aSignInRecord(provider), ...chosen.values(), ...(listConnections?.() ?? [])].filter(
            (one) => one.provider === provider,
          ),
        ),
      keyRefusals,
      runsOnAKey,
      launch: async (connectionId, profileId, owned) => {
        const record = chosen.get(connectionId)!
        const renewal =
          record.authMethod === 'api-key' ? undefined : loginRenewal?.(record.provider)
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
    },
  }
}
