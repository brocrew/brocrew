import { moduleFacts } from '../provider-facts'
import { claudeFacts } from './registration'
import type { AgentRuntime } from '@brobot2/runtime'
import { ClaudeRuntime, type ClaudeStart } from '@brobot2/runtime/claude'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'

export interface ClaudeProgramSeams {
  readonly program: () => string
  readonly managedRoot?: string
  readonly readableFolders?: readonly string[]
}

export function claudeRuntime(seams: ClaudeProgramSeams, start: ClaudeStart): AgentRuntime {
  return new ClaudeRuntime(
    undefined,
    undefined,
    start.launchTokenProvider,
    start.authTokenProviderAsync,
    undefined,
    start.apiKeyProvider,
    undefined,
    start.whyNoLogin,
    seams.program(),
    seams.managedRoot,
    seams.readableFolders,
  )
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
      claudeRuntime(seams.runtime, prepared.start),
  }
}
