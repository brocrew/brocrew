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
  /** The conversation that started it, or `null` for a node in the first generation. */
  readonly parent: string | null
}

interface Building {
  readonly row: ForestRow
  readonly tasks: ForestRow[]
  readonly children: Building[]
  parent: Building | null
  readonly generation: number
  members?: readonly GraphNode[]
  waitingOnParent?: boolean
}

/** Rebuild parent links from the pre-order rows without recursion. */
function buildForest(view: ForestView, grouped = false): { all: Building[]; roots: Building[] } {
  const all: Building[] = []
  const roots: Building[] = []
  // ⛔ **The stack holds the open ancestors** — a conversation row at depth d closes every open
  // row at depth ≥ d, and its parent is what is left on top.
  const open: Building[] = []
  let last: Building | null = null
  for (const row of view.rows) {
    if (row.kind === 'a-task') {
      // ⚑ **A task belongs to the conversation row before it** — the fold emits each conversation's
      // tasks straight after it, and before any child.
      last?.tasks.push(row)
      continue
    }
    while (open.length > 0 && open[open.length - 1]!.row.depth >= row.depth) open.pop()
    const parent = open[open.length - 1] ?? null
    const node: Building = {
      row,
      tasks: [],
      children: [],
      parent,
      generation: parent === null ? 0 : parent.generation + 1,
    }
    if (parent === null) roots.push(node)
    else parent.children.push(node)
    all.push(node)
    open.push(node)
    last = node
  }

  if (!grouped) return { all, roots }

  const buckets = new Map<string, Building[]>()
  for (const node of all) {
    if (node.row.identity === null || node.row.conversationRow?.context) continue
    const parent = node.parent?.row.conversation ?? node.row.conversationRow?.parentNotDrawn ?? null
    const key = JSON.stringify([parent, node.row.identity])
    const bucket = buckets.get(key)
    if (bucket) bucket.push(node)
    else buckets.set(key, [node])
  }
  const replacement = new Map<Building, Building>()
  for (const [key, bucket] of buckets) {
    if (bucket.length < 2) continue
    const members = bucket
      .map(asGraphNode)
      .sort(
        (a, b) =>
          (b.row.conversationRow?.updatedAt ?? 0) - (a.row.conversationRow?.updatedAt ?? 0) ||
          b.row.conversation.localeCompare(a.row.conversation),
      )
    const latest = members[0]!
    const group: Building = {
      ...bucket[0]!,
      row: { ...latest.row, conversation: `group:${key}`, key: `group:${key}` },
      tasks: [],
      children: [],
      members,
      waitingOnParent: members.some(waitsOnIt),
    }
    for (const member of bucket) replacement.set(member, group)
  }
  const groupedNodes: Building[] = []
  const groupedRoots: Building[] = []
  const seen = new Set<Building>()
  for (const original of all) {
    const node = replacement.get(original) ?? {
      ...original,
      children: [],
      waitingOnParent: waitsOnIt(asGraphNode(original)),
    }
    replacement.set(original, node)
    if (seen.has(node)) continue
    seen.add(node)
    groupedNodes.push(node)
  }
  for (const original of all) {
    const node = replacement.get(original)!
    if (!seen.delete(node)) continue
    const parent = original.parent === null ? null : replacement.get(original.parent)!
    // The original parent relation is retained even when its card groups several conversations.
    node.parent = parent
    if (parent) parent.children.push(node)
    else groupedRoots.push(node)
  }
  return { all: groupedNodes, roots: groupedRoots }
}

function asGraphNode(node: Building): GraphNode {
  return {
    row: node.row,
    tasks: node.tasks,
    generation: node.generation,
    parent: node.parent?.row.conversation ?? null,
    ...(node.members ? { members: node.members } : {}),
    ...(node.waitingOnParent === undefined ? {} : { waitingOnParent: node.waitingOnParent }),
  }
}

/** Cards and parent links without placement, for a library to lay out. */
export function forestNodes(view: ForestView, grouped = false): GraphNode[] {
  return buildForest(view, grouped).all.map(asGraphNode)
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
