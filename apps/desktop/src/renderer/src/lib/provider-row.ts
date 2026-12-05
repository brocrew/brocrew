import type { ApiKeyStatus, AuthState, ProviderVersion } from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS } from '../../../shared/runtime-ipc'
import { keyCantBeRead } from './saved-key'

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

/** Where a provider stands, from the same four readings its card shows. */
export function providerStanding(facts: ProviderRowFacts): ProviderStanding | null {
  const program = facts.version?.program
  if ((program && A_STANDING_WARNS[program.standing]) || keyCantBeRead(facts.key))
    return { words: 'Needs setup', tone: 'not-ready' }
  const auth = facts.auth
  if (auth === null) return null
  if (auth.state === 'unknown') return { words: "Couldn't check", tone: 'unknown' }
  if (auth.state !== 'usable') return { words: 'Needs setup', tone: 'not-ready' }
  if (facts.key?.set === true && facts.key.refusedForBilling !== undefined)
    return { words: 'Needs setup', tone: 'not-ready' }
  return facts.atItsLimit === null
    ? { words: 'Ready', tone: 'ready' }
    : { words: 'At its limit', tone: 'at-limit' }
}
