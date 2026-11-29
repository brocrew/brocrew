import type { ResourceRow } from '../db/session-store'
import type { RowToAppend, RowsAppended } from './ledger-appends'

/** One resource row to keep, under the id its caller minted (`newResourceId`). */
export type ResourceToKeep = Omit<ResourceRow, 'createdAt' | 'title'> & { readonly title: string }

interface WorkReplyToRecord {
  readonly at: number
  /** The files it made, then its overflow, in the order the reply names them. */
  readonly resources: readonly ResourceToKeep[]
  /** Its `work_replied` row at the replier's ordinal, then the rows ending its question copies. */
  readonly rows: readonly RowToAppend[]
  readonly onAppended: RowsAppended
}

export interface WorkReplies {
  /**
   * A reply's resources and its rows as one write, all or none. Answers the ordinal each row took,
   * in order.
   */
  recordWorkReply(reply: WorkReplyToRecord): Promise<readonly number[]>
}
