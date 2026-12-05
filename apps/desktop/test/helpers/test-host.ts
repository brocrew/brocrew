import type { AgentRuntime } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import {
  preparedOnARenewedLogin,
  type DoorOfTheHost,
  type HostDoor,
} from '../../src/main/providers/index'
import {
  RuntimeHost as ProductRuntimeHost,
  type RuntimeHostDeps,
} from '../../src/main/runtime/runtime-host'
import { aDoor, ownStandingOver } from './a-door'

export * from '../../src/main/runtime/runtime-host'

/** The host's dependencies as a test writes them: a door, or the two pieces one is made from. */
export type TestHostDeps = Omit<
  RuntimeHostDeps,
  'door' | 'createRuntime' | 'prepareProviderHome'
> & {
  door?: RuntimeHostDeps['door']
  createRuntime?(provider: Provider): AgentRuntime
  prepareProviderHome?(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): string | Promise<string>
  /** The saved connections of the door made here; each provider's sign-in when left out. */
  records?: readonly ProviderConnection[]
}

/** A door whose launch is the test's own home preparation and runtime. */
export function doorOver(deps: TestHostDeps): HostDoor & DoorOfTheHost {
  const door: HostDoor = aDoor(() => '', deps.records, {
    folder: (connectionId, profileId) =>
      deps.providerHomePath(recordOf(connectionId).provider, profileId),
  })
  function recordOf(connectionId: string): ProviderConnection {
    const record = door.recorded().find((one) => one.id === connectionId)
    if (!record) throw new Error('The selected connection is unavailable')
    return record
  }
  return {
    ...door,
    ownStanding: ownStandingOver(door, deps.apiKeys),
    launch: async (
      connectionId: string,
      profileId: string,
      owned?: Parameters<DoorOfTheHost['launch']>[2],
    ) => {
      const record = recordOf(connectionId)
      const { provider } = record
      const { home, loginRenewed } = await preparedOnARenewedLogin(
        record.authMethod === 'api-key' ? undefined : deps.loginRenewal?.(provider),
        async () => deps.prepareProviderHome!(provider, profileId),
        owned,
      )
      return { folder: home, runtime: deps.createRuntime!(provider), revision: 0, loginRenewed }
    },
  }
}

/** The product's host, behind a door. A test imports this one in place of it. */
export class RuntimeHost extends ProductRuntimeHost {
  constructor(deps: TestHostDeps) {
    super({ ...deps, door: deps.door ?? doorOver(deps) })
  }
}
