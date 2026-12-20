import type { CallerAgent } from '../../../../../plugins/shared/conversation-messages'
import { DEFAULT_PROFILE_ID, foldProfileName } from '../../shared/profile-name'
import type { SessionStore } from '../db/session-store'

/**
 * The agent a tool call comes from: its profile slug in folded form (an empty or missing profile is
 * the default one) and its current display name, or the slug when it has none or is unknown.
 */
export function agentCalling(
  store: Pick<SessionStore, 'agentIdentityOf'>,
  profile: string | null | undefined,
): CallerAgent {
  const slug = foldProfileName(profile ? profile : DEFAULT_PROFILE_ID)
  const name = store.agentIdentityOf(slug)?.displayName?.trim()
  return { slug, name: name ? name : slug }
}
