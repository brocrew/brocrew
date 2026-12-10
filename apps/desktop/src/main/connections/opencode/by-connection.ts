import type { AgentRuntime, AuthState } from '@brobot2/runtime'
import type { OpencodeStart } from '@brobot2/runtime/opencode'
import type { PreparedConnection, ProviderHomePaths } from '@brobot2/runtime/provider-module'
import type { ProviderConnection } from '@brobot2/shared'
import type { HomeAuthOperations, ProviderHomeStrategy } from '../access'
import type { ApiKeys } from '../secrets'
import { checkOpencodeEndpoint, opencodeApiKey, opencodeLocal } from './model-endpoint'

type PrepareFolder = (profileId: string) => Promise<string>

export function opencodeHomeStrategy(prepareFolder: PrepareFolder): ProviderHomeStrategy {
  return { prepare: prepareFolder }
}

export function opencodeAuth(paths: ProviderHomePaths): HomeAuthOperations {
  return {
    signInHeld: () => false,
    credentialHome: (profileId) => paths.homeOf(profileId),
    check: async () => ({ state: 'unknown', reason: 'Check the model connection.' }),
    async probe(_profileId, signal, connection): Promise<AuthState> {
      const checked = await checkOpencodeEndpoint(connection, null, signal)
      return checked.ok
        ? { state: 'usable', login: 'none', expiresAt: null, notTheProgramLogin: true }
        : { state: 'unknown', reason: checked.reason }
    },
    reprovision: () => 'unchanged',
    signIn: async () => {
      throw new Error('Choose a model connection.')
    },
    replaceARefusedCopy: async () => 'not-tried',
  }
}

export function opencodeConnectionInputs(keys: Pick<ApiKeys, 'current'>) {
  return {
    keyFor: async (connectionId: string) =>
      (await keys.current('opencode', connectionId))?.key ?? null,
  }
}

export async function prepareOpencodeLaunch(
  prepareFolder: PrepareFolder,
  { keyFor }: ReturnType<typeof opencodeConnectionInputs>,
  runtimeFor: (prepared: PreparedConnection<OpencodeStart>) => AgentRuntime,
  profileId: string,
  connection: ProviderConnection,
): Promise<{ readonly home: string; readonly runtime: AgentRuntime }> {
  const kind = connection.authMethod === 'api-key' ? opencodeApiKey : opencodeLocal
  const start = await kind.prepare({
    record: connection,
    folder: '',
    secret: () => keyFor(connection.id),
  })
  const folder = await prepareFolder(profileId)
  return {
    home: folder,
    runtime: runtimeFor({ connectionId: connection.id, revision: 0, folder, start }),
  }
}
