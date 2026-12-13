import { moduleFacts } from '../provider-facts'
import { claudeFacts } from './registration'
import type { AgentRuntime } from '@brobot2/runtime'
import type { ClaudeLaunch } from '@brobot2/runtime/claude'
import { theAppsHost } from '@brobot2/runtime/host'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'

export interface ClaudeProgramSeams {
  readonly program: () => string
  readonly managedRoot?: string
  readonly readableFolders?: readonly string[]
}

export function createClaudeModule(
  seams: {
    readonly program?: import('../program-policy').ProviderProgramOperations
    readonly runtime: ClaudeProgramSeams
  },
  host = theAppsHost({ claude: seams.runtime }),
) {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(claudeFacts),
    /** A runtime on the prepared connection, built by the agent host; its folder is each conversation's. */
    runtimeFor: (prepared: PreparedConnection<ClaudeLaunch>): AgentRuntime =>
      host.runtimeFor('claude', async () => {
        const apiKey = (await prepared.start.apiKeyProvider?.()) ?? null
        // The launch's one read of the login, which its folder check has already made.
        const login = apiKey ? undefined : await prepared.start.launchTokenProvider()
        // Why there is no login is worked out only when there is neither a key nor a login.
        return {
          apiKey,
          login,
          whyNoLogin: apiKey || login ? undefined : prepared.start.whyNoLogin(),
        }
      }),
  }
}
