import type { RuntimeCommandKind } from '../../shared/runtime-ipc'

// Let these commands keep their own answers during shutdown.
const ANSWERED_DURING_A_QUIT: ReadonlySet<RuntimeCommandKind> = new Set([
  'capabilities',
  'providerCatalogue',
  'profiles',
  'stopLooking',
  'providerUsage',
  'checkProviderAuth',
  'reprovisionProviderHomes',
  'reprovisionProviderAuth',
  'signInProvider',
  'cancelProviderSignIn',
  'createSession',
])

export function refusedDuringAQuit(kind: RuntimeCommandKind): string {
  return `BroCrew is shutting down, so ${kind} was not asked of its database`
}

export { ANSWERED_DURING_A_QUIT }
