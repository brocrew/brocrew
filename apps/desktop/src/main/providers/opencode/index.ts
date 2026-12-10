import type { AgentRuntime } from '@brobot2/runtime'
import { createOpencodeRuntime, type OpencodeStart } from '@brobot2/runtime/opencode'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'
import { moduleFacts } from '../provider-facts'
import { opencodeFacts } from './registration'

export interface OpencodeRuntimeSeams {
  readonly command: () => string
}

export function createOpencodeModule(seams: {
  readonly program?: import('../program-policy').ProviderProgramOperations
  readonly runtime: OpencodeRuntimeSeams
}) {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(opencodeFacts),
    /** A fresh runtime on the prepared connection; the program is looked up as it is made. */
    runtimeFor: (prepared: PreparedConnection<OpencodeStart>): AgentRuntime =>
      createOpencodeRuntime(seams.runtime.command(), prepared.start),
  }
}
