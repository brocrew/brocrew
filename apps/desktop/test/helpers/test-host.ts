import '../../../../packages/runtime/test/helpers/runtimes-with-no-host'
import type { AgentRuntime } from '@brobot2/runtime'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { compatibilityConnectionId, type Provider, type ProviderConnection } from '@brobot2/shared'
import {
  preparedOnARenewedLogin,
  programLoginOver,
  type DoorOfTheHost,
  type HostDoor,
  type ProviderAuthOps,
} from '../../src/main/providers/index'
import {
  RuntimeHost as ProductRuntimeHost,
  type RuntimeHostDeps,
} from '../../src/main/runtime/runtime-host'
import type { AgentDoor, AgentFolderOps } from '../../src/main/agent-launch'
import { aDoor, agentDoorFor, keysOver, ownStandingOver, type KeyPieces } from './a-door'

export * from '../../src/main/runtime/runtime-host'

/**
 * The host's dependencies as a test writes them: a door, or the two pieces one is made from, and the
 * folder work the door does for a start.
 */
export type TestHostDeps = Omit<RuntimeHostDeps, 'door' | 'createRuntime' | 'prepareProviderHome'> &
  AgentFolderOps &
  KeyPieces & {
    door?: DoorOfTheHost | AgentDoor
    providerAuth?: ProviderAuthOps
    createRuntime?(provider: Provider): AgentRuntime
    prepareProviderHome?(
      provider: Provider,
      profileId: string,
      connectionId?: string,
    ): string | Promise<string>
    loginRenewal?(provider: Provider): LoginRenewalOperations | undefined
    /** The saved connections of the door made here; each provider's sign-in when left out. */
    records?: readonly ProviderConnection[]
    /** Whether a conversation with nothing picked runs on the provider's built-in key. */
    keyWhenUnasked?(provider: Provider): boolean
  }

function builtInRecords(methods: readonly ('sign-in' | 'api-key')[]): ProviderConnection[] {
  return (['claude', 'codex'] as const).flatMap((provider) =>
    methods.map((authMethod) => ({
      id: compatibilityConnectionId(provider, authMethod),
      provider,
      name: authMethod,
      authMethod,
      credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
      enabled: true,
    })),
  )
}

/** A door whose launch is the test's own home preparation and runtime. */
export function doorOver(deps: TestHostDeps): HostDoor & DoorOfTheHost {
  const records =
    deps.records ?? (deps.keyWhenUnasked ? builtInRecords(['sign-in', 'api-key']) : undefined)
  const door: HostDoor = aDoor(() => '', records)
  function recordOf(connectionId: string): ProviderConnection {
    const record = door.recorded().find((one) => one.id === connectionId)
    if (!record) throw new Error('The selected connection is unavailable')
    return record
  }
  const keys = keysOver(() => door.recorded(), deps, deps.now)
  return {
    ...door,
    keys,
    runsOnTheProgramLogin: (provider, connectionId) =>
      connectionId === undefined
        ? !keys.saved(provider).set
        : recordOf(connectionId).authMethod !== 'api-key',
    ...(deps.providerAuth === undefined
      ? {}
      : { programLogin: programLoginOver(deps.providerAuth) }),
    chosen: (provider, recorded) =>
      door.chosen(
        provider,
        recorded === undefined && deps.keyWhenUnasked?.(provider)
          ? compatibilityConnectionId(provider, 'api-key')
          : recorded,
      ),
    ownStanding: ownStandingOver({ ...door, keys }, deps.apiKeys),
    launch: async (
      connectionId: string,
      profileId: string,
      owned?: Parameters<DoorOfTheHost['launch']>[2],
    ) => {
      const record = recordOf(connectionId)
      const { provider } = record
      const renewal = record.authMethod === 'api-key' ? undefined : deps.loginRenewal?.(provider)
      const { home, loginRenewed } = await preparedOnARenewedLogin(
        renewal,
        async () => deps.prepareProviderHome!(provider, profileId),
        owned,
      )
      const runtime = deps.createRuntime!(provider)
      return { folder: home, runtime, revision: 0, loginRenewed, renewal }
    },
  }
}

/** The product's host, behind a door. A test imports this one in place of it. */
export class RuntimeHost extends ProductRuntimeHost {
  constructor(deps: TestHostDeps) {
    super({ ...deps, door: agentDoorFor(deps.door ?? doorOver(deps), deps) })
  }
}
