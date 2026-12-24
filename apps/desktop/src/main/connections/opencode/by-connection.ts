import type { AgentRuntime, AuthState } from '@brobot2/runtime'
import { ollamaSays, type OpencodeStart } from '@brobot2/runtime/opencode'
import type { PreparedConnection, ProviderHomePaths } from '@brobot2/runtime/provider-module'
import type { HomeAuthOperations, ProviderHomeStrategy } from '../access'
import type { ApiKeys } from '../secrets'
import { connectionLaunch } from '../prepare'
import { checkOpencodeEndpoint, opencodeApiKey, opencodeLocal } from './model-endpoint'

type PrepareFolder = (profileId: string) => Promise<string>

const READY: AuthState = { state: 'usable', login: 'none', expiresAt: null }

export function opencodeHomeStrategy(prepareFolder: PrepareFolder): ProviderHomeStrategy {
  return { prepare: prepareFolder }
}

export function opencodeAuth(paths: ProviderHomePaths): HomeAuthOperations {
  return {
    signInHeld: () => false,
    credentialHome: (profileId) => paths.homeOf(profileId),
    async check(_profileId, signal, connection): Promise<AuthState> {
      const checked = await checkOpencodeEndpoint(connection, null, signal)
      if (checked.ok) return READY
      if (checked.why === undefined) return { state: 'unknown', reason: checked.reason }
      const reason = ollamaSays(checked.why, connection.baseUrl!, 'press Check again')
      return { state: 'unknown', reason, server: 'cannot-connect' }
    },
    reprovision: () => 'unchanged',
    signIn: async () => {
      throw new Error('Choose a model connection.')
    },
  }
}

export function opencodeConnectionInputs(keys: Pick<ApiKeys, 'current'>) {
  return {
    keyFor: async (connectionId: string) =>
      (await keys.current('opencode', connectionId))?.key ?? null,
  }
}

export function opencodeConnectionLaunch(
  paths: ProviderHomePaths,
  prepareFolder: PrepareFolder,
  { keyFor }: ReturnType<typeof opencodeConnectionInputs>,
  runtimeFor: (prepared: PreparedConnection<OpencodeStart>) => AgentRuntime,
) {
  return connectionLaunch({
    homeOf: (profileId) => paths.homeOf(profileId),
    folder: prepareFolder,
    secret: keyFor,
    kinds: [opencodeLocal, opencodeApiKey],
    runtimeFor,
  })
}
