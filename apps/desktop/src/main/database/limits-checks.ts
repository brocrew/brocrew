import { PROVIDER_WALL_LOOKBACK_MS } from '../../shared/provider-limit'
import type { LimitsReadInput, LimitsReadResult } from '../db/limits-read-protocol'

/** Where the limits writer stood when sampled: which writer, how many changes, and when. */
export interface LimitsWriterStamp {
  readonly writer: object
  readonly totalChanges: bigint
  readonly dataVersion: bigint
  readonly at: number
}

/** A non-negative 64-bit SQLite counter. */
export const integer = (value: unknown): value is bigint =>
  typeof value === 'bigint' && value >= 0n && value <= 9_223_372_036_854_775_807n

export function completeCanonicalLimits(result: LimitsReadResult): boolean {
  return (
    result.canonical.walk === 'every-provider-wall-recently-recorded' &&
    result.canonical.rowsUnread === 0 &&
    (result.canonical.ledgersSkipped ?? 0) === 0 &&
    result.canonical.rows.length <= 2_048 &&
    result.canonical.rows.every(
      (row) => Number.isFinite(row.at) && (row.resetsAt === null || Number.isFinite(row.resetsAt)),
    )
  )
}

/** A dated result can be prepared as current only while the writer and time boundaries agree. */
export function freshLimitsSnapshot(
  input: LimitsReadInput,
  result: LimitsReadResult,
  before: LimitsWriterStamp | null,
  after: LimitsWriterStamp | null,
): boolean {
  if (
    before === null ||
    after === null ||
    before.writer !== after.writer ||
    before.totalChanges !== after.totalChanges ||
    before.dataVersion !== after.dataVersion ||
    !integer(before.totalChanges) ||
    !integer(before.dataVersion) ||
    !Number.isFinite(before.at) ||
    !Number.isFinite(after.at) ||
    before.at > after.at ||
    input.operation !== result.operation ||
    input.databaseEpoch !== result.databaseEpoch ||
    input.signInEpoch !== result.signInEpoch ||
    input.capturedAt !== result.inputCapturedAt ||
    !completeCanonicalLimits(result)
  )
    return false
  const instants = [
    before.at,
    result.readStartedAt,
    result.snapshotPinStartedAt,
    result.snapshotPinnedAt,
    result.evaluatedAt,
    result.readFinishedAt,
    after.at,
  ]
  if (instants.some((at, i) => !Number.isFinite(at) || (i > 0 && at < instants[i - 1]!)))
    return false
  return result.canonical.rows.every((row) => {
    const lookbackEnd = row.at + PROVIDER_WALL_LOOKBACK_MS
    return (
      Number.isFinite(lookbackEnd) &&
      lookbackEnd > after.at &&
      (row.resetsAt === null || row.resetsAt > after.at)
    )
  })
}
