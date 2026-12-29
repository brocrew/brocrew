import type { PieceRow } from './task-contracts'
import { TASK_IS_OPEN } from './work-report-contracts'

/**
 * How a listing chooses what to show and what only to count, shared by the tool that lists and the
 * window worker that reads what it may show, so both choose by one rule.
 */
export interface ListingAsked {
  readonly listing: 'open' | 'ended' | 'all'
  readonly limit: number
}

/** How many rows go by each word, in the order the words are first met. */
export function countedBy<Row>(
  rows: readonly Row[],
  word: (row: Row) => string,
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of rows) counts[word(row)] = (counts[word(row)] ?? 0) + 1
  return counts
}

/**
 * What a listing shows of rows that are open or over: the open ones whole (unless only the ended
 * ones were asked for), any `kept` beside them in every listing — over, and still this caller's to
 * read, so never cut by the limit — then the other ended ones newest first up to the limit, and the
 * rest only counted.
 */
export function listedOf<Row>(
  rows: readonly Row[],
  asked: ListingAsked,
  is: {
    readonly open: (row: Row) => boolean
    /** Over, and listed whole all the same. */
    readonly kept: (row: Row) => boolean
    readonly endedAt: (row: Row) => number | null
  },
): {
  readonly whole: readonly Row[]
  readonly ended: readonly Row[]
  readonly rest: readonly Row[]
} {
  const open = rows.filter(is.open)
  const kept = rows.filter((row) => !is.open(row) && is.kept(row))
  const keptOrOpen = new Set([...open, ...kept])
  const over = rows
    .filter((row) => !keptOrOpen.has(row))
    .sort((a, b) => (is.endedAt(b) ?? 0) - (is.endedAt(a) ?? 0))
  const ended = asked.listing === 'open' ? [] : over.slice(0, asked.limit)
  return {
    whole: asked.listing === 'ended' ? kept : [...open, ...kept],
    ended,
    rest: [...over.slice(ended.length), ...(asked.listing === 'ended' ? open : [])],
  }
}

/**
 * The order given work is shown in, in the Work tab and on every level of the Tasks tab: what is
 * open as it was given, then what is over, newest first. `given` is in the order it was given.
 */
export function openThenEnded<Row>(
  given: readonly Row[],
  open: (row: Row) => boolean,
): { readonly open: readonly Row[]; readonly ended: readonly Row[] } {
  return { open: given.filter(open), ended: given.filter((row) => !open(row)).reverse() }
}

/** The word a piece is counted under: `open`, or how it ended. */
export const howAPieceEnded = (piece: Pick<PieceRow, 'state' | 'outcome'>): string =>
  TASK_IS_OPEN[piece.state] ? 'open' : (piece.outcome ?? piece.state)

/** `first`'s counts, then `then`'s added on, each word kept where it was first met. */
export function countsTogether(
  first: Readonly<Record<string, number>>,
  then: Readonly<Record<string, number>>,
): Record<string, number> {
  const counts: Record<string, number> = { ...first }
  for (const [word, count] of Object.entries(then)) counts[word] = (counts[word] ?? 0) + count
  return counts
}
