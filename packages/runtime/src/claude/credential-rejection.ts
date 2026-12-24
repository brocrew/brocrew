import type { ClaudeAuthTokenProviderAsync } from './auth'
import type { RuntimeEvent } from '../events'

/** How Claude begins to say that nobody is signed in. */
const NOBODY_SIGNED_IN = 'Not logged in'

/**
 * On a server Claude's own words stay where its account sign-in was not refused: it runs on a key
 * from its own settings, or nobody is signed in. The app words a refused one, for every provider.
 */
export function providerSignInWords(event: RuntimeEvent, onItsOwnKey: boolean): RuntimeEvent {
  return event.type === 'error' &&
    (event.cause === 'auth' || event.cause === 'auth_stale') &&
    (onItsOwnKey || event.message.startsWith(NOBODY_SIGNED_IN))
    ? { ...event, presentation: { message: event.message, providersWords: true } }
    : event
}

export async function rejectedCredentialCause(
  onAKey: boolean,
  launchCredential: string | null,
  currentLogin?: ClaudeAuthTokenProviderAsync,
): Promise<'auth' | 'auth_stale'> {
  if (onAKey || launchCredential === null || !currentLogin) return 'auth_stale'
  try {
    const current = await currentLogin()
    if (current !== null && current === launchCredential) return 'auth'
  } catch {
    // An unreadable credential cannot prove the rejected token is still current.
  }
  return 'auth_stale'
}
