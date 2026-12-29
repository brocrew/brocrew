import type { ForestRow, ForestView } from './the-forest'

/** Fold the pre-order rows into cards with their parent links; `forest-layout.ts` places them. */

/** ⚑ One conversation in the graph, with the tasks it holds. */
export interface GraphNode {
  /** The representative row; group members retain their original conversation ids. */
  readonly row: ForestRow
  /** ⚑ **The tasks this conversation holds**, in the list's order — the rows that followed it. */
  readonly tasks: readonly ForestRow[]
  readonly members?: readonly GraphNode[]
  readonly waitingOnParent?: boolean
  /** 0 for a conversation a person started (or whose starter this reading did not draw). */
  readonly generation: number
  /** The parent card, or the original parent conversation for a group member. */
  readonly parent: string | null
}

function conversationCards(view: ForestView): GraphNode[] {
  const cards: GraphNode[] = []
  const open: GraphNode[] = []
  let tasks: ForestRow[] | null = null
  for (const row of view.rows) {
    if (row.kind === 'a-task') {
      tasks?.push(row)
      continue
    }
    while (open.length > 0 && open[open.length - 1]!.row.depth >= row.depth) open.pop()
    const parent = open[open.length - 1]
    tasks = []
    const card: GraphNode = {
      row,
      tasks,
      parent: parent?.row.conversation ?? null,
      generation: parent === undefined ? 0 : parent.generation + 1,
    }
    cards.push(card)
    open.push(card)
  }
  return cards
}

function groupCards(conversations: readonly GraphNode[]): GraphNode[] {
  const generations: GraphNode[][] = []
  for (const node of conversations) (generations[node.generation] ??= []).push(node)

  const groups = new Map<string, { anchor: string; card: GraphNode }>()
  // A generation's cards must be known before deciding which children share a parent.
  for (const generation of generations) {
    const buckets = new Map<string, GraphNode[]>()
    for (const node of generation) {
      if (node.row.identity === null || node.row.conversationRow?.context) continue
      const parent =
        node.parent === null
          ? (node.row.conversationRow?.parentNotDrawn ?? null)
          : (groups.get(node.parent)?.anchor ?? node.parent)
      const key = JSON.stringify([parent, node.row.identity])
      const bucket = buckets.get(key)
      if (bucket) bucket.push(node)
      else buckets.set(key, [node])
    }

    for (const [key, members] of buckets) {
      if (members.length < 2) continue
      members.sort(
        (a, b) =>
          (b.row.conversationRow?.updatedAt ?? 0) - (a.row.conversationRow?.updatedAt ?? 0) ||
          b.row.conversation.localeCompare(a.row.conversation),
      )
      const latest = members[0]!
      const id = `group:${key}`
      // Use an original ID so a deeper card's key stays short and independent of recency.
      const anchor = members.reduce(
        (first, member) => (member.row.conversation < first ? member.row.conversation : first),
        latest.row.conversation,
      )
      const group = {
        anchor,
        card: {
          ...latest,
          row: { ...latest.row, conversation: id, key: id },
          tasks: [],
          members,
          waitingOnParent: members.some(waitsOnIt),
        },
      }
      for (const member of members) groups.set(member.row.conversation, group)
    }
  }

  const drawn = new Map<string, GraphNode>()
  for (const original of conversations) {
    const card = groups.get(original.row.conversation)?.card ?? original
    if (drawn.has(card.row.conversation)) continue
    drawn.set(card.row.conversation, {
      ...card,
      parent:
        original.parent === null
          ? null
          : (groups.get(original.parent)?.card.row.conversation ?? original.parent),
      waitingOnParent: card.waitingOnParent ?? waitsOnIt(original),
    })
  }
  return [...drawn.values()]
}

/** Cards and parent links without placement, for a library to lay out. */
export function forestNodes(view: ForestView, grouped = false): GraphNode[] {
  const cards = conversationCards(view)
  return byStart(grouped ? groupCards(cards) : cards)
}

/**
 * Siblings in the order they started, the oldest first: that never changes, so a card keeps its
 * place while agents work. A group stands where its oldest member does.
 */
function byStart(cards: readonly GraphNode[]): GraphNode[] {
  const started = (card: GraphNode): number =>
    Math.min(...(card.members ?? [card]).map(({ row }) => row.conversationRow?.startedAt ?? 0))
  const under = new Map<string | null, { card: GraphNode; at: number }[]>()
  for (const card of cards) {
    const siblings = under.get(card.parent)
    const one = { card, at: started(card) }
    if (siblings) siblings.push(one)
    else under.set(card.parent, [one])
  }
  /** The first to visit stands last. */
  const lastFirst = (parent: string | null): GraphNode[] =>
    (under.get(parent) ?? [])
      .sort((a, b) => b.at - a.at || b.card.row.conversation.localeCompare(a.card.row.conversation))
      .map(({ card }) => card)
  const ordered: GraphNode[] = []
  const open = lastFirst(null)
  while (open.length > 0) {
    const card = open.pop()!
    ordered.push(card)
    open.push(...lastFirst(card.row.conversation))
  }
  return ordered
}

/**
 * A dashed link means the child still holds open work its parent gave it, including stalled and waiting states. Do not count work from another giver or a root. Neither conversation's current activity changes that relationship.
 */
export function waitsOnIt(node: GraphNode): boolean {
  if (node.waitingOnParent !== undefined) return node.waitingOnParent
  return (
    node.parent !== null &&
    node.tasks.some((task) => task.taskRow?.open === true && task.taskRow.giver === node.parent)
  )
}
