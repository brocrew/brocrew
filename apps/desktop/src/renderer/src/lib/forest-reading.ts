import {
  FOREST_PAGE,
  type ForestReading,
  type ForestListed,
  type ForestNodesPage,
  type ForestScope,
  type TheWholeForest,
} from '../../../shared/the-whole-forest'
import type { LedgerWalk } from '../../../shared/question-contracts'
import type { ForestNode } from '../../../shared/the-whole-forest'

export interface ForestSnapshot {
  readonly reading: ForestReading
  readonly forest: TheWholeForest
  readonly loaded: number
  readonly expected: number
  readonly complete: boolean
}

export interface ForestReader {
  forestReading(scope: ForestScope): Promise<ForestReading | null>
  forestNodes(
    reading: ForestListed,
    conversations: readonly string[],
  ): Promise<ForestNodesPage | null>
}

/** Whether what is shown is a graph of this scope, whole or not. */
export function aGraphStands(shown: ForestSnapshot | null, scope: ForestScope): boolean {
  if (shown === null) return false
  const of = shown.reading.scope
  const conversation = (one: ForestScope): string | null =>
    one.is === 'the-tree-of' ? one.conversation : null
  return of.window === scope.window && conversation(of) === conversation(scope)
}

/**
 * Whether `shown` is a whole graph of `scope`. While it is, a refresh takes its place only once it
 * is whole too, so no card goes and comes back, and one that fails leaves it standing.
 */
export function aWholeGraphStands(shown: ForestSnapshot | null, scope: ForestScope): boolean {
  return shown?.complete === true && aGraphStands(shown, scope)
}

/** A refresh that fails is tried once more by itself. When that fails too, the graph says so. */
export function oneQuietRetry(): { mayTryAgain(): boolean; reset(): void } {
  let failed = 0
  return {
    mayTryAgain: () => (failed += 1) === 1,
    reset: () => {
      failed = 0
    },
  }
}

/** Publish each page with its original membership and clock; stop asking when the view moves. */
export async function readForestPages(
  reader: ForestReader,
  scope: ForestScope,
  current: () => boolean,
  publish: (snapshot: ForestSnapshot) => void,
): Promise<boolean> {
  const reading = await reader.forestReading(scope)
  if (!current() || reading === null) return false
  let nodes = reading.nodes
  const expected = reading.members.admitted.length + reading.context.length + reading.behind.length
  let loaded = nodes.ledgers
  // Each step lays out and draws every card again. So after the first page a step waits until at
  // least twice as many cards are there, and the window isn't busy for as long as the pages come.
  let shown = 0
  const send = (complete: boolean): void => {
    if (!complete && loaded < shown * 2) return
    shown = loaded
    publish({
      reading,
      loaded,
      expected,
      complete,
      forest: {
        readAt: reading.readAt,
        conversations: expected,
        heldByNoAgent: reading.heldByNoAgent,
        nodes,
      },
    })
  }
  send(reading.unfolded.length === 0)
  // The first answer supplies the page order, so a page never re-applies a moving time window.
  for (let offset = 0; offset < reading.unfolded.length; offset += FOREST_PAGE) {
    if (!current()) return false
    const page = await reader.forestNodes(
      { members: reading.members, context: reading.context, behind: reading.behind },
      reading.unfolded.slice(offset, offset + FOREST_PAGE),
    )
    if (!current() || page === null || page.gone.length > 0) return false
    nodes = appendNodes(nodes, page.nodes)
    loaded += page.nodes.ledgers
    send(offset + FOREST_PAGE >= reading.unfolded.length)
  }
  return true
}

function appendNodes(
  left: LedgerWalk<ForestNode>,
  right: LedgerWalk<ForestNode>,
): LedgerWalk<ForestNode> {
  return {
    ...left,
    rows: [...left.rows, ...right.rows],
    ledgers: left.ledgers + right.ledgers,
    rowsUnread: left.rowsUnread + right.rowsUnread,
    ...((left.ledgersSkipped ?? 0) + (right.ledgersSkipped ?? 0) > 0
      ? { ledgersSkipped: (left.ledgersSkipped ?? 0) + (right.ledgersSkipped ?? 0) }
      : {}),
  }
}
