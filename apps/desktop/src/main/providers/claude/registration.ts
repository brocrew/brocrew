import { CLAUDE_CONFIG_LAYOUT } from '@brobot2/runtime/claude'
import type { ProviderFacts } from '../provider-facts'
import { authPolicy } from './auth-policy'
import { discovery } from './discovery'
import { instructions } from './instructions'
import { keptRules } from './kept-rules'
import { CLAUDE_INSTRUCTIONS_FILE } from './layout.mjs'
import { memory } from './memory'
import { skills } from './skills'
import { snapshot } from './snapshot'
import { standingOf } from './tested-versions'
import { transcripts } from './transcripts'
import { usageWindow } from './usage-window'

export const claudeFacts: ProviderFacts = {
  signInKey: (profileId: string) => `claude:${profileId}`,
  signInConflict(holder: string, asked: string): Error {
    if (holder === asked)
      return new Error('a claude sign-in is already in progress for this profile')
    return new Error(
      `a claude sign-in is already in progress for the profile "${holder}" — only one can run ` +
        'at a time, because claude sends its browser redirect to one fixed port on this machine. ' +
        'Finish or cancel that one, then try again.',
    )
  },
  config: CLAUDE_CONFIG_LAYOUT,
  deletionWords: [
    ["the machine's conventional Claude home", 'Claude’s own folder'],
    [
      'the CLAUDE_CONFIG_DIR this shell redirects to',
      'the folder Claude is set to keep its files in',
    ],
  ],
  launch: { freshTimeoutMs: 15_000, resumeTimeoutMs: 15_000 },
  workspaceInstructionFile: CLAUDE_INSTRUCTIONS_FILE,
  programStanding: (version) => standingOf(version),
  usageWindow,
  authPolicy,
  transcripts,
  discovery,
  instructions,
  memory,
  snapshot,
  skills,
  keptRules,
}
