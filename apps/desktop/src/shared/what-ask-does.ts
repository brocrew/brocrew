import type { ProviderCapabilities } from '@brobot2/shared'

export const ASKS_FIRST = 'Asks before acting.'
export const ASKS_WHEN_NEEDED = 'Asks for permission when needed.'
const ASKS_OUTSIDE = 'Edits this folder without asking. Asks before most other changes.'

/** What Ask does for one provider's agent in the place it runs. */
export function askMeansIn(
  approvals: ProviderCapabilities['approvals'] | undefined,
  place: 'mac' | 'windows' | 'server',
): string {
  if (approvals?.worksInItsFoldersUnasked?.includes(place)) return ASKS_OUTSIDE
  if (place === 'windows' && approvals?.mayRunCommandsWithoutAskingOnWindows) {
    return `${ASKS_WHEN_NEEDED} Some commands can run without asking.`
  }
  return ASKS_FIRST
}
