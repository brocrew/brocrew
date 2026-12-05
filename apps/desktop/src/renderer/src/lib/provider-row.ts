import { compatibilityConnectionId } from '@brobot2/shared'
import type {
  ApiKeyStatus,
  AuthState,
  Provider,
  ProviderUsageReading,
  ProviderVersion,
} from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS } from '../../../shared/runtime-ipc'
import { signInProblem } from './credential-words'
import { keyCantBeRead } from './saved-key'
import { readingSays, readingStatus } from './usage-limit'

export interface ProviderStanding {
  readonly words: 'Ready' | 'Needs setup' | 'At its limit' | "Couldn't check"
  readonly tone: 'ready' | 'not-ready' | 'at-limit' | 'unknown'
}
export interface ProviderRowFacts {
  readonly auth: AuthState | null
  readonly key: ApiKeyStatus | null
  readonly version: ProviderVersion | null
  readonly atItsLimit: string | null
}

/** The same four readings head the list and the provider's existing controls. */
export function providerStanding(facts: ProviderRowFacts): ProviderStanding | null {
  const program = facts.version?.program
  if ((program && A_STANDING_WARNS[program.standing]) || keyCantBeRead(facts.key))
    return { words: 'Needs setup', tone: 'not-ready' }
  const auth = facts.auth
  if (auth === null) return null
  if (auth.state === 'unknown') return { words: "Couldn't check", tone: 'unknown' }
  if (auth.state !== 'usable') return { words: 'Needs setup', tone: 'not-ready' }
  if (
    auth.login === 'api-key' &&
    facts.key?.set === true &&
    facts.key.refusedForBilling !== undefined
  )
    return { words: 'Needs setup', tone: 'not-ready' }
  return facts.atItsLimit === null
    ? { words: 'Ready', tone: 'ready' }
    : { words: 'At its limit', tone: 'at-limit' }
}

/**
 * The row's one line. Its usage is of the connection its standing was read on, and only of a window
 * that has not reset; an unconfirmed one is still dated.
 */
export function providerRowDetail(
  facts: ProviderRowFacts,
  readings: readonly ProviderUsageReading[] | null,
  now: number,
  provider: Provider,
): string {
  const standing = providerStanding(facts)
  if (standing === null) return 'Checking…'
  if (standing.tone === 'not-ready') {
    const program = facts.version?.program
    return program && A_STANDING_WARNS[program.standing]
      ? program.said
      : 'Sign in or use an API key.'
  }
  if (standing.tone === 'unknown')
    return facts.auth?.state === 'unknown'
      ? signInProblem(facts.auth)
      : "Couldn't check this provider."
  if (facts.atItsLimit !== null) return facts.atItsLimit
  const onAKey = facts.auth?.state === 'usable' && facts.auth.login === 'api-key'
  const connectionId = compatibilityConnectionId(provider, onAKey ? 'api-key' : 'sign-in')
  const tightest =
    readings?.reduce<ProviderUsageReading | null>(
      (held, reading) =>
        reading.connectionId === connectionId &&
        (reading.resetsAt === null || reading.resetsAt > now) &&
        reading.usedPercent !== null &&
        (held === null || reading.usedPercent > (held.usedPercent ?? -1))
          ? reading
          : held,
      null,
    ) ?? null
  if (tightest !== null) {
    const status = readingStatus(tightest, now)
    return `${readingSays(tightest, now)}${status ? ` ${status}` : ''}`
  }
  return onAKey ? 'Runs on the saved API key.' : 'No usage reading yet.'
}
