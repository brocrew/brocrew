import type { RuntimeHost } from '../../src/main/runtime/runtime-host'

/**
 * What the work check read of a piece's recovery that only has to wait: the app knows it, and a
 * person is shown nothing, since there is nothing for them to do.
 */
export function pendingRecoveryOf(host: RuntimeHost, piece: string): unknown {
  const reading = (
    host as unknown as {
      reconciliationReading(): {
        rows: readonly { piece: string; recoveryIncident?: { kind: string } | null }[]
      }
    }
  ).reconciliationReading()
  return reading.rows.find((row) => row.piece === piece)?.recoveryIncident
}
