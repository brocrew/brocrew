import type { GivenInput } from '../../shared/documents'
import type { WorkGivenEvent } from '../../shared/task-events'
import type { WorkRow } from '../db/session-store'

/** Work a conversation takes on itself, as its host read it before the write. */
interface WorkToTakeOn {
  readonly owner: string
  /** The piece it is taken under, or `null` for the owner's own root, written here if missing. */
  readonly under: WorkRow | null
  /** `work_<uuid>`, minted by the host before the write. */
  readonly piece: string
  readonly title: string
  readonly brief: string
  readonly definitionOfDone: string
  readonly inputs: readonly GivenInput[]
  /** The id its held brief waits under at a service, or `null` when nothing is held. */
  readonly messageId: string | null
  /** The lowest ordinal it may take: the live session's own counter. */
  readonly ordinalAtLeast: number
  /** When the root is opened, read before `at`, and only when a root may be written. */
  readonly rootAt: number | null
  readonly at: number
}

interface WorkTakenOn {
  /**
   * The piece it was taken under: the one named, or the owner's root, written only if it had none.
   */
  readonly under: WorkRow
  readonly number: number
  readonly label: string
  readonly ordinal: number
  readonly event: WorkGivenEvent
}

export interface WorkRecords {
  /**
   * Work a conversation takes on: its root if it has none, the next number under it, and the piece
   * with its `work_given` row, as one write.
   */
  takeOnWork(take: WorkToTakeOn): Promise<WorkTakenOn>
}
