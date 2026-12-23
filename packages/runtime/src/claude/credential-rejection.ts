import type { ClaudeAuthTokenProviderAsync } from './auth'
import type { ClaudeStart } from './start'
import type { RuntimeEvent } from '../events'

export function providerSignInWords(event: RuntimeEvent): RuntimeEvent {
  return event.type === 'error' && (event.cause === 'auth' || event.cause === 'auth_stale')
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

const asALogin = (token: string | null) =>
  token === null ? null : { accessToken: token, ended: false }

/**
 * Whether the stored login still is the one a conversation was launched on: true once it was
 * replaced by one that works; 'ended' while it has ended, which a renewal cures and which is not a
 * replacement. A login that cannot be read is not judged.
 */
export async function storedLogin(
  launchedOn: string | null,
  tokenNow: ClaudeAuthTokenProviderAsync | undefined,
  /** The Keychain's login read once; without it the check is the token alone and sees no end. */
  loginNow: ClaudeStart['loginNow'] | undefined,
): Promise<boolean | 'ended'> {
  if (launchedOn === null || !tokenNow) return false
  const login = loginNow ? await loginNow() : asALogin(await tokenNow())
  if (login === null) return false
  // A stored login that has ended is no use, whether or not it is the one launched on.
  if (login.ended) return 'ended'
  return login.accessToken !== launchedOn
}
