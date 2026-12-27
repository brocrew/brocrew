import { workGivenOut } from '../../shared/piece-called'
import type { RowsUnread } from '../../shared/rows-unread'
import type { PieceRow } from '../../shared/task-contracts'
import type { WorkUnder, WorkUnderAsked } from '../../shared/work-under'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import type { SessionStore } from './session-store'

/**
 * One level of given work. Every holder of the level is folded once, which the window's worker keeps
 * from its other reads; waits are looked up only for the rows of the page.
 */
export function readWorkUnder(
  store: Pick<
    SessionStore,
    | 'childrenOf'
    | 'piecesOwnedBy'
    | 'piecesWithTheirWaits'
    | 'countChildrenAfter'
    | 'conversationBinding'
  >,
  asked: WorkUnderAsked,
  unread: RowsUnread,
): WorkUnder {
  const folded = new Map<string, ReadonlyMap<string, PieceRow>>()
  const piecesOf = (owner: string): ReadonlyMap<string, PieceRow> => {
    let pieces = folded.get(owner)
    if (pieces === undefined) {
      pieces = new Map(store.piecesOwnedBy(owner, unread).map((piece) => [piece.piece, piece]))
      folded.set(owner, pieces)
    }
    return pieces
  }
  const level = store.childrenOf(asked.piece).flatMap((child) => {
    const piece = piecesOf(child.owner).get(child.piece)
    return piece === undefined ? [] : [{ number: child.number, piece }]
  })
  const open = level.filter(({ piece }) => TASK_IS_OPEN[piece.state])
  const ended = level.filter(({ piece }) => !TASK_IS_OPEN[piece.state])
  const from = (asked.list === 'open' ? open : ended)
    .filter(({ number }) => asked.before === undefined || number < asked.before)
    .reverse()
  const page = from.slice(0, asked.limit)
  // Asked once for the page, so rows waiting on one conversation share its lookup. The first
  // argument is used only where no pieces are handed over.
  const rows = store.piecesWithTheirWaits(
    asked.piece,
    unread,
    page.map(({ piece }) => piece),
  )
  return {
    rows: rows.map((piece) => ({
      ...workGivenOut(piece, store.conversationBinding(piece.owner)?.identity ?? null),
      holder: piece.owner,
      under: store.countChildrenAfter(piece.piece, 0),
    })),
    next: from.length > page.length ? page.at(-1)!.number : null,
    open: open.length,
    ended: ended.length,
    unread: store.countChildrenAfter(asked.piece, 0) - level.length,
  }
}
