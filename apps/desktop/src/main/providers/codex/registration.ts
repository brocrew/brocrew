import { CODEX_CONFIG_LAYOUT } from '@brobot2/runtime/codex'
import type { ProviderFacts } from '../provider-facts'
import { authPolicy } from './auth-policy'
import { discovery } from './discovery'
import { instructions } from './instructions'
import { keptRules } from './kept-rules'
import { effortFromLaunchSettings } from './launch-settings'
import { CODEX_INSTRUCTIONS_FILE } from './layout.mjs'
import { memory } from './memory'
import { skills } from './skills'
import { snapshot } from './snapshot'
import { transcripts } from './transcripts'
import { usageWindow } from './usage-window'

export const codexFacts: ProviderFacts = {
  signInKey: () => 'codex',
  signInConflict(holder: string, asked: string): Error {
    if (holder === asked)
      return new Error('a codex sign-in is already in progress for this profile')
    return new Error(
      `a codex sign-in is already in progress for the profile "${holder}" — only one can run ` +
        'at a time, because codex sends its browser redirect to one fixed port on this machine. ' +
        'Finish or cancel that one, then try again.',
    )
  },
  config: CODEX_CONFIG_LAYOUT,
  deletionWords: [
    ["the machine's conventional Codex home", 'Codex’s own folder'],
    ['the CODEX_HOME this shell redirects to', 'the folder Codex is set to keep its files in'],
  ],
  launch: {
    freshTimeoutMs: 15_000,
    resumeTimeoutMs: 60_000,
    effortFromSettings: effortFromLaunchSettings,
  },
  workspaceInstructionFile: CODEX_INSTRUCTIONS_FILE,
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
