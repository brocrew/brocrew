export interface RowsUnread {
  in(sessionId: string): SkipNote
  readonly count: number
  readonly ledgersSkipped: number
}

export const THE_WHOLE_LEDGER = 'the-whole-ledger'
export type SkipNote = (ordinal: number | typeof THE_WHOLE_LEDGER, cause?: string) => void

export function rowsUnreadOnce(): RowsUnread {
  const seen = new Set<string>()
  const skipped = new Set<string>()
  return {
    // Separate the ledger id and ordinal so distinct rows cannot share a key.
    in: (sessionId) => (ordinal) => {
      if (ordinal === THE_WHOLE_LEDGER) {
        skipped.add(sessionId)
        return
      }
      seen.add(`${sessionId}\u0000${String(ordinal)}`)
    },
    get count() {
      return seen.size
    },
    get ledgersSkipped() {
      return skipped.size
    },
  }
}

/**
 * `own`, whose notes also reach `answer`: a read that decides from what it alone could not read,
 * and is part of an answer that says how much it could not read.
 */
export function notedInBoth(own: RowsUnread, answer: RowsUnread): RowsUnread {
  return {
    in: (sessionId) => {
      const mine = own.in(sessionId)
      const theirs = answer.in(sessionId)
      return (ordinal) => {
        mine(ordinal)
        theirs(ordinal)
      }
    },
    get count() {
      return own.count
    },
    get ledgersSkipped() {
      return own.ledgersSkipped
    },
  }
}
