import type { ClaudeAuthTokenProviderAsync } from './auth'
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
