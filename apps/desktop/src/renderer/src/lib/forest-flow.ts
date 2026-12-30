import { onScopeDispose, watch, type Ref } from 'vue'
import type { Edge, Node, VueFlowStore } from '@vue-flow/core'

/** The most cards made in one go; while they are made the window answers nobody. */
const MADE_AT_ONCE = 250

/**
 * Keeps Vue Flow's own cards and lines as `nodes` and `edges` say, touching only those that came,
 * went or moved. Handed a whole list instead, it makes every card anew. Where many came, those
 * nearest `middle`, the place in the drawing a person sees, are made first and the others in the
 * frames after.
 */
export function keepFlowInStep(
  flow: VueFlowStore,
  nodes: Readonly<Ref<readonly Node[]>>,
  edges: Readonly<Ref<readonly Edge[]>>,
  middle: () => { readonly x: number; readonly y: number },
): void {
  /** The frame in which the next of the missing cards are made. */
  let frame: number | null = null

  /** The missing ones nearest to what a person sees, as many as are made in one go. */
  function nearest(missing: readonly Node[]): readonly Node[] {
    if (missing.length <= MADE_AT_ONCE) return missing
    const { x, y } = middle()
    const away = ({ position }: Node): number => Math.hypot(position.x - x, position.y - y)
    return [...missing].sort((a, b) => away(a) - away(b)).slice(0, MADE_AT_ONCE)
  }

  function keepTheCards(): void {
    const now = nodes.value
    const missing: Node[] = []
    for (const node of now) {
      const drawn = flow.findNode(node.id)
      if (drawn === undefined) missing.push(node)
      else if (drawn.position.x !== node.position.x || drawn.position.y !== node.position.y)
        drawn.position = node.position
    }
    // While others are still to come, only their own frame makes more: a press gets through between.
    const next = frame === null ? nearest(missing) : []
    if (next.length === 0 && flow.nodes.value.length === now.length - missing.length) return
    if (next.length > 0) flow.addNodes([...next])
    flow.nodes.value = now.flatMap(({ id }) => flow.findNode(id) ?? [])
    keepTheLines()
    if (frame !== null || next.length === missing.length) return
    // The second frame begins once the first was drawn.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = null
        keepTheCards()
      })
    })
  }

  function keepTheLines(): void {
    const now = edges.value.filter(
      ({ source, target }) => flow.findNode(source) !== undefined && flow.findNode(target),
    )
    const fresh: Edge[] = []
    for (const edge of now) {
      const drawn = flow.findEdge(edge.id)
      if (drawn === undefined || drawn.source !== edge.source) {
        fresh.push(edge)
        continue
      }
      if (drawn.animated !== edge.animated) drawn.animated = edge.animated
      if (drawn.ariaLabel !== edge.ariaLabel) drawn.ariaLabel = edge.ariaLabel
    }
    if (fresh.length === 0 && flow.edges.value.length === now.length) return
    const again = new Set(fresh.map(({ id }) => id))
    flow.edges.value = flow.edges.value.filter(({ id }) => !again.has(id))
    flow.addEdges(fresh)
    flow.edges.value = now.flatMap(({ id }) => flow.findEdge(id) ?? [])
  }

  watch(nodes, keepTheCards, { immediate: true })
  watch(edges, keepTheLines, { immediate: true })
  onScopeDispose(() => {
    if (frame !== null) cancelAnimationFrame(frame)
  })
}
