/**
 * The version every main-to-window publication carries. Main stamps each answer and push with the
 * publication sequence at the moment its value was composed; a window draws a state only when its
 * stamp is newer than the one it holds (see `live-session-records.ts`). Cache validity in main
 * never uses these stamps.
 */

/** One main process's publisher: `run` per process, `n` per full resync. */
export interface PublicationEpoch {
  readonly run: string
  readonly n: number
  /** Why `n` moved: main writes 'resync' when it publishes everything again. */
  readonly reason?: 'resync'
}

export type Population =
  'listing' | 'states' | 'waits' | 'forest' | 'persons' | 'roster' | 'files' | 'cast'

export type Coverage =
  | { readonly population: Population; readonly scope?: string; readonly complete: true }
  | {
      readonly population: Population
      readonly scope?: string
      readonly complete: false
      readonly ids: readonly string[]
      /** Every row was read, and a newer write landed meanwhile: the next look reads it. */
      readonly behind?: true
    }

export interface Published {
  readonly epoch: PublicationEpoch
  /**
   * Main's publication sequence when this value was composed. It only rises within a run, across
   * epochs too, and main advances it at every resync before any answer of the new epoch, so that
   * answer is newer than anything a window still holds from the epoch before.
   */
  readonly seq: number
  readonly covers: Coverage
}

export type EpochDecision = 'hold' | 'accept' | 'drop' | 'advance'

/**
 * Whether a message from `incoming` may be applied while `current` is the publisher a handshake
 * named. Before the handshake answers, messages are held. Another run is never adopted by arrival.
 */
export function epochDecision(
  current: PublicationEpoch | null,
  incoming: PublicationEpoch,
): EpochDecision {
  if (current === null) return 'hold'
  if (incoming.run !== current.run || incoming.n < current.n) return 'drop'
  return incoming.n === current.n ? 'accept' : 'advance'
}
