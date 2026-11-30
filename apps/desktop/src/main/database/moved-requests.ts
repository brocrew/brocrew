import type { MoveOffer, MoveRequestAck } from '../../shared/move-contracts'
import type { ActedBy } from '../../shared/who-did-it'
import type { RowToAppend, RowsAppended } from './ledger-appends'

interface MoveToRecord {
  readonly source: string
  readonly requestId: string
  /** The Move as the host read it: it is written only while the source still binds this one. */
  readonly offer: MoveOffer
  readonly by: ActedBy
  /** The source turn whose words it carries, as the host read it; `null` when it found none. */
  readonly originalOrdinal: number | null
  /** The destination's held words, then the source's decisions. */
  readonly rows: readonly RowToAppend[]
  /** Written after them, only when the destination leaves the archive with this Move. */
  readonly leavingTheArchive: readonly RowToAppend[]
  /** Run only when the Move's rows were written: see {@link RowsAppended}. */
  readonly onAppended: RowsAppended
}

type RecordedMove =
  | {
      readonly kind: 'recorded'
      /** The ordinal each row took, in order. */
      readonly ordinals: readonly number[]
      /** Whether the destination left the archive with it. */
      readonly removedFromTheArchive: boolean
    }
  /** A person already decided this turn's Move: nothing was written. */
  | {
      readonly kind: 'decided-before'
      readonly decision: Exclude<MoveRequestAck, { outcome: 'refused' }>
    }

export interface MovedRequests {
  /**
   * A person's Move, its decisions and the destination's archive removal, as one write, while the
   * offer still binds and its question is still open. A Move that no longer stands is refused in
   * the words the person reads, and nothing is written.
   */
  recordMovedRequest(move: MoveToRecord): Promise<RecordedMove>
}
