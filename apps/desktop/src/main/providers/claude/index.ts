import { moduleFacts } from '../provider-facts'
import { claudeFacts } from './registration'
import type { AgentRuntime } from '@brobot2/runtime'
import type { ClaudeStart } from '@brobot2/runtime/claude'
import { agentHost } from '@brobot2/runtime/host'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'

export interface ClaudeProgramSeams {
  readonly program: () => string
  readonly managedRoot?: string
  readonly readableFolders?: readonly string[]
}

export function createClaudeModule(seams: {
  readonly program?: import('../program-policy').ProviderProgramOperations
  readonly runtime: ClaudeProgramSeams
}) {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(claudeFacts),
    /** A fresh runtime on the prepared connection; its folder is each conversation's. */
    runtimeFor: (prepared: PreparedConnection<ClaudeStart>): AgentRuntime =>
      agentHost({ claude: seams.runtime }).runtimeFor('claude', prepared.start),
  }
}
