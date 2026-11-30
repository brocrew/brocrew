/** How a piece reads as waiting on purpose, over what the ledger fold sees under it. */
import type { PieceRow, StatusLine, TaskState } from './task-contracts'
import { A_WAIT_ON_PURPOSE_OUTLASTS } from './stalled-work'

/**
 * A piece read as waiting on purpose: what a stall or a drive left on the row is dropped, since
 * neither is what it stands on now.
 */
export function asWaitingOnPurpose(row: PieceRow): PieceRow {
  const next: { -readonly [K in keyof PieceRow]: PieceRow[K] } = {
    ...row,
    state: 'waiting-on-purpose',
    parkedOver: row.state,
    stalledBecause: null,
    stalledAt: null,
    stalledBy: null,
  }
  delete next.stoppedInTheBackground
  delete next.stoppedOnALimit
  delete next.stoppedOnALogin
  delete next.aTurnMayGoBackToIt
  delete next.answeredAPersonAt
  return next
}

/**
 * Whether a piece reads as waiting on purpose: its newest status line carries the mark, and
 * what the fold sees under it is a drive's end or a wait on a person, never a piece left with nobody
 * or a stall a person must act on ({@link A_WAIT_ON_PURPOSE_OUTLASTS}).
 */
export function readsAsWaitingOnPurpose(row: PieceRow): boolean {
  if (row.statusLine?.waiting !== true) return false
  if (row.state === 'stalled') {
    return row.stalledBecause !== null && A_WAIT_ON_PURPOSE_OUTLASTS[row.stalledBecause]
  }
  return (
    row.state === 'working' ||
    row.state === 'waiting-on-the-person-who-asked' ||
    row.state === 'waiting-on-the-person-who-wrote'
  )
}

/** The state a reader is shown: `waiting-on-purpose` where the mark covers what is under it. */
export function theStateAsRead(row: PieceRow): TaskState {
  return readsAsWaitingOnPurpose(row) ? 'waiting-on-purpose' : row.state
}

/** A status line with its wait on purpose taken off, or the line as it was when it marks none. */
export function withoutTheWait(line: StatusLine | null): StatusLine | null {
  if (line?.waiting !== true) return line
  return { text: line.text, by: line.by, at: line.at }
}
