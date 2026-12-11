import { providerRecord, type Provider } from '@brobot2/shared'
import {
  foldProviderLimits,
  USAGE_NEARS_ITS_LIMIT_AT,
  usageWarnings,
  wallsFromUsage,
  type ProviderLimitSeen,
} from '../../shared/provider-limit'
import type { LedgerWalk } from '../../shared/question-contracts'
import { drawnInTheTitleBar } from '../../shared/usage-window'
import { wallMeaning } from './limit-meaning'
import { usagePeriod, warningWindow } from './usage-period'

/** A usage reading as a person's limits use it, with the account it was read on when known. */
export interface ReadingInUse {
  readonly window: string
  readonly usedPercent: number | null
  readonly resetsAt: number | null
  readonly at: number
  readonly account?: string
  /** Kept by an earlier run and not yet confirmed: it names its account and warns of nothing. */
  readonly unconfirmed?: true
}

/** The account id written on a recorded limit: `<provider>:<account|sign-in>:<id>`. */
export function limitIdentity(provider: Provider, kind: 'account' | 'sign-in', id: string): string {
  return `${provider}:${kind}:${id}`
}

/** The id a reading carries for a recorded limit's account; `undefined` when it cannot be read. */
function readingAccountOf(provider: Provider, identity: string | undefined): string | undefined {
  for (const kind of ['account', 'sign-in'] as const) {
    const prefix = limitIdentity(provider, kind, '')
    if (identity?.startsWith(prefix) === true && identity.length > prefix.length)
      return identity.slice(prefix.length)
  }
  return undefined
}

interface ReadOnAnAccount {
  readonly window: string
  readonly at: number
  readonly account?: string
}

/**
 * The account in use: the one the newest reading the title bar draws was read on
 * ({@link drawnInTheTitleBar}). Readings kept by an earlier run name it too, since they are shown.
 */
export function accountInUse(
  provider: Provider,
  readings: readonly ReadOnAnAccount[],
): string | undefined {
  let newest: ReadOnAnAccount | undefined
  for (const one of readings) {
    if (!drawnInTheTitleBar(usagePeriod(provider, one.window))) continue
    if (newest === undefined || one.at >= newest.at) newest = one
  }
  return newest?.account
}

/**
 * Readings of the account in use plus those of no known account, or all when none is in use.
 * The shown usage and the limit notices both filter through this.
 */
export function readingsOfTheAccountInUse<Reading extends ReadOnAnAccount>(
  provider: Provider,
  readings: readonly Reading[],
): readonly Reading[] {
  const inUse = accountInUse(provider, readings)
  if (inUse === undefined) return readings
  return readings.filter((one) => one.account === undefined || one.account === inUse)
}

/**
 * Drops a limit recorded on another account, and an about-to-stop warning a newer counted
 * reading of its window supersedes (for a known account, only its own reading). A stopped limit with no reset time is
 * dropped when the newer counted readings are all well under it. Unconfirmed readings are not counted.
 */
export function limitsOfTheAccountInUse(
  walk: LedgerWalk<ProviderLimitSeen>,
  usage: Readonly<Partial<Record<Provider, readonly ReadingInUse[]>>>,
  now: number,
): LedgerWalk<ProviderLimitSeen> {
  const inUse = providerRecord((provider) => accountInUse(provider, usage[provider] ?? []))
  const ofAnother = (provider: Provider, account: string | undefined): boolean =>
    inUse[provider] !== undefined && account !== undefined && account !== inUse[provider]
  const counted = providerRecord((provider) =>
    readingsOfTheAccountInUse(provider, usage[provider] ?? []).filter(
      (one) => one.unconfirmed !== true,
    ),
  )
  // Chosen by the warnings' own rules, at any figure.
  const speaking = usageWarnings(counted, [], now, warningWindow, 0)
  const outdated = (wall: ProviderLimitSeen, account: string | undefined): boolean => {
    // A refusal that named no reset ends only with a success, so the provider's own figures, newer
    // than it and none near the limit, end it too. A figure of another window can't clear this one,
    // so one near its limit keeps it.
    if (wall.standing === 'stopped' && wall.resetsAt === null) {
      const newer = counted[wall.provider].filter(
        (one) => one.at > wall.at && (account === undefined || one.account === account),
      )
      return (
        newer.length > 0 &&
        newer.every((one) => one.usedPercent !== null && one.usedPercent < USAGE_NEARS_ITS_LIMIT_AT)
      )
    }
    if (wall.standing !== 'about-to-stop') return false
    const figure = wallMeaning(wall).used
    return speaking.some(({ reading, wall: its }) => {
      const used = reading.usedPercent
      if (
        its.provider !== wall.provider ||
        reading.window !== wall.window ||
        reading.at <= wall.at ||
        used === null
      )
        return false
      // A known account's warning gives way only to that account's own reading.
      if (account !== undefined)
        return reading.account === account && used >= USAGE_NEARS_ITS_LIMIT_AT
      return used >= USAGE_NEARS_ITS_LIMIT_AT || (figure !== null && used < figure)
    })
  }
  const rows = walk.rows.filter((wall) => {
    const account = readingAccountOf(wall.provider, wall.account)
    return !ofAnother(wall.provider, account) && !outdated(wall, account)
  })
  const near = wallsFromUsage(counted, rows, now, warningWindow)
  if (near.length === 0 && rows.length === walk.rows.length) return walk
  return { ...walk, rows: foldProviderLimits([...rows, ...near], [], now) }
}
