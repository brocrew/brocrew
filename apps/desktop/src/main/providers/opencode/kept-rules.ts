import type { KeptRulePolicy } from '@brobot2/runtime/provider-module'

/** OpenCode's saved permissions live in its database, which this app neither reads nor edits. */
export const keptRules: KeptRulePolicy = {
  projectFolders: () => [],
  files: () => [],
  remove: () => {
    throw new Error('BroCrew doesn’t edit OpenCode’s rules.')
  },
}
