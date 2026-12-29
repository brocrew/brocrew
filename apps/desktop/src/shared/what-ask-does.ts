import type { ProviderCapabilities } from '@brobot2/shared'

export const ASKS_FIRST = 'Asks before acting.'
export const ASKS_WHEN_NEEDED = 'Asks when needed.'
const ASKS_OUTSIDE = 'Edits this folder without asking. Asks before most other changes.'

/** What Ask does for one provider's agent in the place it runs. */
export function askMeansIn(
  approvals: ProviderCapabilities['approvals'] | undefined,
  place: 'mac' | 'windows' | 'server',
): string {
  if (approvals?.worksInItsFoldersUnasked?.includes(place)) return ASKS_OUTSIDE
  if (place === 'windows' && approvals?.mayWorkUnaskedOnWindows) {
    return `${ASKS_WHEN_NEEDED} May edit files or run commands without asking.`
  }
  return ASKS_FIRST
}
