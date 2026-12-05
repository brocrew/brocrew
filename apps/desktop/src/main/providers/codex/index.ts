import { moduleFacts } from '../provider-facts'
import { codexFacts } from './registration'
import type { AgentRuntime } from '@brobot2/runtime'
import {
  CodexRuntime,
  createSpawnTransportFactory,
  ensureCodexMemoryConfig,
  removeStaleCodexPermissionConfig,
  type CodexStart,
} from '@brobot2/runtime/codex'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'

export interface CodexRuntimeSeams {
  readonly command: () => string
}

export function codexRuntime(seams: CodexRuntimeSeams, start: CodexStart): AgentRuntime {
  return new CodexRuntime(
    createSpawnTransportFactory(seams.command()),
    start.authHealth,
    start.apiKey,
    start.signIn,
  )
}

/** Codex's own settings in a folder a conversation runs in. */
export function writeCodexSettings(folder: string): void {
  removeStaleCodexPermissionConfig(folder)
  ensureCodexMemoryConfig(folder)
}

export function createCodexModule(seams: {
  readonly program?: import('../program-policy').ProviderProgramOperations
  readonly runtime: CodexRuntimeSeams
}) {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(codexFacts),
    /** A fresh runtime on the prepared connection; its folder is each conversation's. */
    runtimeFor: (prepared: PreparedConnection<CodexStart>): AgentRuntime =>
      codexRuntime(seams.runtime, prepared.start),
  }
}
