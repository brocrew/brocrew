import type { KeptRulePolicy } from '@brobot2/runtime/provider-module'

/** BroCrew's cards answer OpenCode once or deny, so it saves no rule of its own. */
export const keptRules: KeptRulePolicy = {
  projectFolders: () => [],
  files: () => [],
  remove: () => {
    throw new Error('BroCrew doesn’t edit OpenCode’s rules.')
  },
}
