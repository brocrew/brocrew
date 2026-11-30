import type { CheckpointRow } from '../db/window-fold-checkpoint'

/** The window reader's folds, kept for the next start, as an awaited command (card 327). */
export interface WindowCheckpoint {
  /**
   * Keeps `rows` only if no other connection committed since `seenAt`, this connection's data
   * version when the caller looked. `true` when they were kept.
   */
  keep(madeBy: string, rows: readonly CheckpointRow[], seenAt: bigint): Promise<boolean>
}
