import { workGivenOut } from '../../shared/piece-called'
import type { RowsUnread } from '../../shared/rows-unread'
import type { PieceRow } from '../../shared/task-contracts'
import type { WorkUnder, WorkUnderAsked } from '../../shared/work-under'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import type { SessionStore } from './session-store'

type Store = Pick<
  SessionStore,
  | 'childrenOf'
  | 'piecesOwnedBy'
  | 'piecesWithTheirWaits'
  | 'countChildrenAfter'
  | 'conversationBinding'
  | 'rootOf'
>

/** A piece at its place in the level: its number under its parent, or its turn at its holder. */
interface Placed {
  readonly at: number
  readonly piece: PieceRow
}

/** Every holder of the level is folded once, which the window's worker keeps from its other reads. */
function piecesUnder(store: Store, parent: string, unread: RowsUnread): readonly Placed[] {
  const folded = new Map<string, ReadonlyMap<string, PieceRow>>()
  const piecesOf = (owner: string): ReadonlyMap<string, PieceRow> => {
    let pieces = folded.get(owner)
    if (pieces === undefined) {
      pieces = new Map(store.piecesOwnedBy(owner, unread).map((piece) => [piece.piece, piece]))
      folded.set(owner, pieces)
    }
    return pieces
  }
  return store.childrenOf(parent).flatMap((child) => {
    const piece = piecesOf(child.owner).get(child.piece)
    return piece === undefined ? [] : [{ at: child.number, piece }]
  })
}

/**
 * What a conversation holds, each at its turn in the whole list. Work it took on itself stands under
 * its own root or a piece it holds, and is that level's, not this one's.
 */
function piecesHeldBy(
  store: Store,
  holder: string,
  root: string | undefined,
  unread: RowsUnread,
): readonly Placed[] {
  const pieces = store.piecesOwnedBy(holder, unread)
  const own = new Set([root, ...pieces.map((piece) => piece.piece)])
  return pieces.flatMap((piece, at) => (own.has(piece.parent) ? [] : [{ at: at + 1, piece }]))
}

/** One level of given work; waits are looked up only for the rows of the page. */
export function readWorkUnder(store: Store, asked: WorkUnderAsked, unread: RowsUnread): WorkUnder {
  const root = asked.level === 'under' ? null : store.rootOf(asked.of)
  const level =
    asked.level === 'under'
      ? piecesUnder(store, asked.of, unread)
      : piecesHeldBy(store, asked.of, root?.piece, unread)
  // Counted before the waits are looked up, which can meet other conversations' unread rows.
  const missed =
    asked.level === 'under'
      ? store.countChildrenAfter(asked.of, 0) - level.length
      : unread.count + unread.ledgersSkipped
  const isOpen = asked.list === 'open'
  const listed = level.filter(({ piece }) => TASK_IS_OPEN[piece.state] === isOpen)
  const { past } = asked
  const from = isOpen
    ? listed.filter(({ at }) => past === undefined || at > past)
    : listed.filter(({ at }) => past === undefined || at < past).reverse()
  const page = from.slice(0, asked.limit)
  // Asked once for the page, so rows waiting on one conversation share its lookup. The first
  // argument is used only where no pieces are handed over.
  const rows = store.piecesWithTheirWaits(
    asked.of,
    unread,
    page.map(({ piece }) => piece),
  )
  const answer = {
    rows: rows.map((piece) => ({
      ...workGivenOut(piece, store.conversationBinding(piece.owner)?.identity ?? null),
      under: store.countChildrenAfter(piece.piece, 0),
    })),
    next: from.length > page.length ? page.at(-1)!.at : null,
    open: isOpen ? listed.length : level.length - listed.length,
    ended: isOpen ? level.length - listed.length : listed.length,
  }
  if (asked.level === 'under') return { ...answer, unread: missed }
  return {
    ...answer,
    unread: missed,
    root:
      root === null || store.countChildrenAfter(root.piece, 0) === 0
        ? null
        : { piece: root.piece, label: root.label, title: root.title },
  }
}
