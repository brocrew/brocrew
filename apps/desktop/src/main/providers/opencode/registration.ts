import { MODEL_LOAD_WAIT_MS } from '@brobot2/runtime/opencode'
import { usageWindowDetails } from '../../../shared/usage-window'
import type { ProviderFacts } from '../provider-facts'
import { authPolicy } from './auth-policy'
import { discovery } from './discovery'
import { instructions } from './instructions'
import { keptRules } from './kept-rules'
import { workspaceInstructionFile } from './layout.mjs'
import { memory } from './memory'
import { skills } from './skills'
import { transcripts } from './transcripts'

export const opencodeFacts: ProviderFacts = {
  signInKey: () => 'opencode',
  signInConflict: () => new Error('OpenCode has no sign-in.'),
  config: {
    homeEnv: 'XDG_CONFIG_HOME',
    model:
      'BroCrew gives OpenCode its model, tools and permissions at each start. A config file in ' +
      'config/opencode here is read too.',
    authNote: null,
    files: [
      {
        name: 'data/opencode/opencode.db',
        note: 'OpenCode’s own conversations',
      },
    ],
  },
  deletionWords: [],
  launch: {
    freshTimeoutMs: MODEL_LOAD_WAIT_MS + 30_000,
    resumeTimeoutMs: MODEL_LOAD_WAIT_MS + 30_000,
  },
  workspaceInstructionFile,
  usageWindow: (window) => usageWindowDetails(window, null),
  authPolicy,
  transcripts,
  discovery,
  instructions,
  memory,
  // No capture of OpenCode's own instructions is bundled.
  snapshot: { fileFor: () => null },
  skills,
  keptRules,
}
