import type { AgentRuntime } from '@brobot2/runtime'
import type { OpencodeStart } from '@brobot2/runtime/opencode'
import { theAppsHost } from '@brobot2/runtime/host'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'
import { moduleFacts } from '../provider-facts'
import { opencodeFacts } from './registration'

export interface OpencodeRuntimeSeams {
  readonly command: () => string
}

export function createOpencodeModule(
  seams: {
    readonly program?: import('../program-policy').ProviderProgramOperations
    readonly runtime: OpencodeRuntimeSeams
  },
  host = theAppsHost({ opencode: seams.runtime }),
) {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(opencodeFacts),
    /** The common host builds the runtime on this connection's endpoint. */
    runtimeFor: (prepared: PreparedConnection<OpencodeStart>): AgentRuntime =>
      host.runtimeFor('opencode', () => prepared.start),
  }
}
