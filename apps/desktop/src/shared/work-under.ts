import type { WorkGivenOut } from './task-contracts'

/** How many pieces one page of a level holds at most. */
export const WORK_UNDER_PAGE = 100

/**
 * One page of a level: the open pieces in the order they were given, or the ended ones newest first.
 * Each page is read at its own moment. A piece can be recorded after one with a higher number, or
 * end between two pages, so after a change the pages already loaded are read again.
 */
export interface WorkUnderAsked {
  /** The pieces given straight under a piece, or the ones a conversation holds. */
  readonly level: 'under' | 'held-by'
  /** The piece, or the conversation. */
  readonly of: string
  readonly list: 'open' | 'ended'
  /** The `next` of the page before; the first page without it. */
  readonly past?: number
  readonly limit: number
}

interface WorkUnderRow extends WorkGivenOut {
  /** How many pieces were given straight under this one. */
  readonly under: number
}

export interface WorkUnder {
  readonly rows: readonly WorkUnderRow[]
  /** Where the next page starts, or null after the last. */
  readonly next: number | null
  /** Of the whole level, not of this page. */
  readonly open: number
  readonly ended: number
  /**
   * Pieces of the level whose state could not be read; for what a conversation holds, the records of
   * its own that could not be read, each of which may be a piece. They are in no list and in neither
   * count, so a level that has some says "at least".
   */
  readonly unread: number
  /**
   * The conversation's own root, where work was given straight under it; null where none was. Only
   * on the level of what a conversation holds.
   */
  readonly root?: {
    readonly piece: string
    readonly label: string
    readonly title: string | null
  } | null
}
