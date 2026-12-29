import type { ProviderCapabilities } from '@brobot2/shared'

export const ASKS_FIRST = 'Asks before acting.'
const ASKS_OUTSIDE = 'Edits this folder without asking. Asks before most other changes.'

/** What Ask does for one provider's agent in the place it runs. */
export function askMeansIn(
  approvals: ProviderCapabilities['approvals'] | undefined,
  place: 'mac' | 'windows' | 'server',
): string {
  return approvals?.worksInItsFoldersUnasked?.includes(place) ? ASKS_OUTSIDE : ASKS_FIRST
}
