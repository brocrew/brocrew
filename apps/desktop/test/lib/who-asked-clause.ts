import { stoppedBy, type StopReading } from '../../src/shared/how-work-stopped'

/**
 * ⚑ **The clause a surface adds when the ledger names an actor** — `null` when it does not.
 *
 * ⛔ **`null` is the ordinary case and not a failure.** A conversation closed mid-turn is stopped
 * with no ask written at all; a surface then says only that the work was stopped, which is all this
 * app knows.
 *
 * ⚠️ **A card answered `cancel` is not such a case.** ⚑ {@link whoCancelledIt} reads the actor off
 * the decision row, so this clause names a person for the press that stopped the turn — and the
 * remaining nulls are a turn nobody asked to stop and a decision written before `477`.
 */
export function whoAskedClause(reading: StopReading): string | null {
  return reading.who === null ? null : stoppedBy(reading.who, reading.asker)
}
