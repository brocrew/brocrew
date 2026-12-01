import { providerLimitFactSchema } from '@brobot2/runtime'
import {
  readProviderLimit,
  type ProviderLimitMeaning,
  type ProviderLimitSeen,
} from '../../shared/provider-limit'
import type { LedgerWalk } from '../../shared/question-contracts'
import { usagePeriod } from './usage-period'

/** Read the adapter's fact, or the notice stored before facts accompanied it. */
export function readLimitEvent(
  event: { message: string; providerLimit?: unknown },
  at: number,
): ProviderLimitSeen | null {
  if (event.providerLimit !== undefined) {
    const fact = providerLimitFactSchema.safeParse(event.providerLimit)
    if (fact.success) return { ...fact.data, said: event.message, at }
  }
  return readProviderLimit(event.message, at)
}

/** Decode adapter diagnostics at the core read boundary, including retained ledger rows. */
export function wallMeaning(wall: ProviderLimitSeen): ProviderLimitMeaning {
  if (wall.usedPercent !== undefined) {
    return {
      word: usagePeriod(wall.provider, wall.window).word,
      used: wall.usedPercent,
      untimed: wall.resetsAt === null,
    }
  }
  return limitMeaning(wall.said)
}

export function limitMeaning(said: string): ProviderLimitMeaning {
  const limit = readProviderLimit(said, 0)
  const used = /(\d+(?:\.\d+)?)% (?:of .+? )?used\b/.exec(said)?.[1]
  return {
    word: limit === null ? null : usagePeriod(limit.provider, limit.window).word,
    used: used === undefined ? null : Number(used),
    untimed: limit !== null && limit.resetsAt === null,
  }
}

export function limitsForDisplay(
  walk: LedgerWalk<ProviderLimitSeen>,
): LedgerWalk<ProviderLimitSeen> {
  return {
    ...walk,
    rows: walk.rows.map((wall) =>
      wall.meaning === undefined ? { ...wall, meaning: wallMeaning(wall) } : wall,
    ),
  }
}
