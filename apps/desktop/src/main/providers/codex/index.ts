import { moduleFacts } from '../provider-facts'
import { codexFacts } from './registration'
import type { AgentRuntime } from '@brobot2/runtime'
import { theAppsHost } from '@brobot2/runtime/host'
import {
  ensureCodexMemoryConfig,
  removeStaleCodexPermissionConfig,
  type CodexLaunch,
  type CodexStart,
} from '@brobot2/runtime/codex'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'

export interface CodexRuntimeSeams {
  readonly command: () => string
  /** How the connections read a Codex folder's sign-in, for the agent host on this Mac. */
  readonly signIn?: CodexStart['signIn']
}

/** Codex's own settings in a folder a conversation runs in. */
export function writeCodexSettings(folder: string): void {
  removeStaleCodexPermissionConfig(folder)
  ensureCodexMemoryConfig(folder)
}

export function createCodexModule(
  seams: {
    readonly program?: import('../program-policy').ProviderProgramOperations
    readonly runtime: CodexRuntimeSeams
  },
  host = theAppsHost({ codex: seams.runtime }),
) {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(codexFacts),
    /** A runtime on the prepared connection, built by the agent host; its folder is each conversation's. */
    runtimeFor: (prepared: PreparedConnection<CodexLaunch>): AgentRuntime =>
      host.runtimeFor('codex', () => ({ apiKey: prepared.start.apiKey ?? null })),
  }
}
