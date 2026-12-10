import { A_CHECK_NOT_ANSWERED_SAYS, signInNotCheckedInTime } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { HostedSession } from './hosted-session'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'

const SIGN_IN_TIMEOUT_MS = 5 * 60_000

const AUTH_CHECK_TIMEOUT_MS = 35_000

/**
 * What a sign-in check the host could not get an answer to says. A check that ran out of time is
 * said apart from one that failed: it may only have waited its turn behind other starts.
 */
export function signInNotChecked(tooSlow: boolean): string {
  return tooSlow
    ? signInNotCheckedInTime(null)
    : `BroCrew could not ask about this sign-in, so it was not checked. ${A_CHECK_NOT_ANSWERED_SAYS} Check again.`
}

const SIGN_IN_CANCEL_TIMEOUT_MS = 3_000

function pendingSignIn(withdraw: () => void): ProviderSignIn {
  return {
    authUrl: '',
    completed: new Promise<never>(() => {}),
    cancel: async () => withdraw(),
  }
}

/** A switch belongs to one home even when OAuth ports are shared. */
function profileSignInKey(provider: Provider, profileId: string): string {
  return `${provider}:${profileId}`
}

function sessionSignInKey(session: Pick<HostedSession, 'provider' | 'profileId'>): string {
  return profileSignInKey(session.provider, session.profileId)
}

class ItsSignInMovedOn extends Error {}

/** One remembered refusal: a provider and the login refused, '' where only one is told apart. */
function refusedLoginKey(provider: Provider, login: string): string {
  return `${provider}\u0000${login}`
}

export {
  AUTH_CHECK_TIMEOUT_MS,
  ItsSignInMovedOn,
  pendingSignIn,
  profileSignInKey,
  sessionSignInKey,
  refusedLoginKey,
  SIGN_IN_CANCEL_TIMEOUT_MS,
  SIGN_IN_TIMEOUT_MS,
}
