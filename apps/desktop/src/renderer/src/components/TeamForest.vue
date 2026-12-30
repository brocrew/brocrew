<script lang="ts">
/** ⚑ How many forest drawings this window has made — each gets its own Vue Flow store. */
let forestDrawings = 0
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, watch } from 'vue'
import {
  Handle,
  Position,
  VueFlow,
  useVueFlow,
  type Edge,
  type Node,
  type NodeChange,
  type ViewportTransform,
} from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import ForestCard from './ForestCard.vue'
import ForestGroupCard from './ForestGroupCard.vue'
import LoadingCards from './LoadingCards.vue'
import type { ForestRow, ForestView } from '../lib/the-forest'
import type { FilesOnWork } from '../lib/files-kept'
import type { ForestWindow } from '../../../shared/the-whole-forest'
import { forestNodes, waitsOnIt, type GraphNode } from '../lib/forest-graph'
import { keepFlowInStep } from '../lib/forest-flow'
import { rightwardForest, type PlacedCard } from '../lib/forest-layout'
import { viewOfCard, viewOfTree, type Box } from '../lib/forest-view'
import { useGraphPlaces, type GraphPlace, type GraphStand } from '../composables/useGraphPlaces'
import { keptIfSame, keptRowsIfSame } from '../lib/kept-if-same'
import { ROWS_UNREAD_LEAD } from '../lib/rows-unread'

/** Draw the given tree with Vue Flow, keeping each conversation's work on its card. */

const props = defineProps<{
  /** ⛔ **`null` until this window has asked** — the tab says so rather than drawing an empty tree. */
  view: ForestView | null
  pending?: boolean
  error?: string | null
  /** ⚑ The conversation a person is in, outlined — absent on the Team page. */
  current?: string | null
  /** Whether the cards count their files: in the Graph tab, not on Team. */
  countsFiles?: boolean
}>()

const emit = defineEmits<{
  retry: []
  /**
   * 🔴 **668 · a node, pressed — the ROW, so the page can open its conversation.** ⚑ The act is
   * the screen's (`506`).
   */
  press: [row: ForestRow]
  /** A file count, pressed: passed straight up. */
  files: [on: FilesOnWork]
}>()

/** ⚑ **One card's width, in pixels**, the gutter between siblings, and the gap between generations. */
const CARD = 312
const GUTTER = 16
const BAND = 48
/** ⚑ A card's height before it is measured — only its first frame is placed with it. */
const UNMEASURED = 96
/** ⚑ The smallest zoom the first view takes — below it a card cannot be read, so it centres instead. */
const LEAST_ZOOM = 0.6
/** The zoom a forest too large to read whole opens with. */
const FIRST_ZOOM = 0.85
/** The smallest zoom there is. */
const SMALLEST_ZOOM = 0.2
/** The room left around a tree shown whole, as a share of it. */
const AROUND = 0.12

/**
 * A finger or a button is down on the drawing: until it lets go the drawing follows the hand and
 * nothing else, and what came in meanwhile waits. A drag reckons from where it began, so the view
 * could not move along with cards that find new places.
 */
const pressing = ref(false)

/** A read in which a card did not change keeps that card. */
const cards = computed<readonly GraphNode[] | null>((was) => {
  if (pressing.value && was) return was
  return props.view === null
    ? null
    : keptRowsIfSame(was, forestNodes(props.view, true), (node) => node.row.conversation)
})

/** Each card by its conversation, read one by one, so a change of one draws that one. */
const cardOf = shallowReactive(new Map<string, GraphNode>())
watch(
  cards,
  (now) => {
    const drawn = new Set(now?.map((node) => node.row.conversation))
    for (const id of cardOf.keys()) if (!drawn.has(id)) cardOf.delete(id)
    for (const node of now ?? []) cardOf.set(node.row.conversation, node)
  },
  { immediate: true },
)
const cardAt = (id: string): GraphNode[] => {
  const card = cardOf.get(id)
  return card ? [card] : []
}

/** ⚑ **One Vue Flow store per drawing** — the Team page and a conversation's tab never share one. */
forestDrawings += 1
const flowId = `forest-${String(forestDrawings)}`
const flow = useVueFlow(flowId)

/** ⚑ **Each card's measured height**, filled as Vue Flow measures them. */
const heights = ref<ReadonlyMap<string, number>>(new Map())
function measured(changes: NodeChange[]): void {
  let next: Map<string, number> | null = null
  for (const change of changes) {
    if (change.type !== 'dimensions' || !change.dimensions) continue
    if (heights.value.get(change.id) === change.dimensions.height) continue
    next ??= new Map(heights.value)
    next.set(change.id, change.dimensions.height)
  }
  if (next) heights.value = next
}

/** Which cards there are and what each hangs on: only that, and a height, moves a card. */
const placed = computed<readonly PlacedCard[]>((was) =>
  keptIfSame(
    was,
    (cards.value ?? []).map(({ row, parent }) => ({
      row: { conversation: row.conversation },
      parent,
    })),
  ),
)

/** Place measured cards, one column per generation, left to right. */
const nodes = computed<readonly Node[]>((was) => {
  if (pressing.value && was) return was
  const coordinates = rightwardForest(placed.value, heights.value, CARD, BAND, GUTTER, UNMEASURED)
  return placed.value.map(({ row }) => ({
    id: row.conversation,
    type: 'agent',
    position: coordinates.get(row.conversation)!,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    draggable: false,
    selectable: false,
    connectable: false,
  }))
})

/** A card as a line between two is said: its conversation, else its agent. */
const saidAs = (card: GraphNode | undefined): string => card?.row.title ?? card?.row.name ?? ''
/**
 * ⚑ **A line from each parent to each child** — 🔴 UI-004 · dashed and moving while the parent waits
 * on the child: while the child holds an open piece its parent gave it ({@link waitsOnIt}). ⛔ It was
 * dashed while the child was mid-turn, which said nothing about the work between them.
 */
const edges = computed<Edge[]>((was) =>
  keptIfSame(
    was,
    (cards.value ?? []).flatMap((node): Edge[] =>
      node.parent === null
        ? []
        : [
            {
              id: `forest-edge-${node.row.conversation}`,
              source: node.parent,
              target: node.row.conversation,
              type: 'smoothstep',
              animated: waitsOnIt(node),
              ariaLabel: `${saidAs(cardOf.get(node.parent))} called ${saidAs(node)}`,
            },
          ],
    ),
  ),
)

/**
 * ⚑ **The first view**: the whole forest when it can be read at a glance, else the conversation a
 * person is in, in the middle as far as the tree fills the room around it. ⚠️ Taken once the cards
 * are measured, and again when the forest first arrives — never on a re-read, so a person's own pan
 * and zoom are theirs.
 */
/** ⚑ D-034 · the conversation on screen, at its place: a replaced one is drawn as its stand-in. */
const currentHere = computed(() =>
  props.current ? (props.view?.placeOf?.get(props.current) ?? props.current) : props.current,
)

/** Every card of a drawing is measured: its first view, or the place a filter has to keep. */
function drawn(): void {
  void firstView()
  void keepTheCard()
}

/** How each graph was left. Without a current conversation it is the Team page's. */
const places = useGraphPlaces()
const placeKey = (): string => props.current ?? 'team'
let viewed = false
async function firstView(): Promise<void> {
  if (viewed || nodes.value.length === 0) return
  viewed = true
  await nextTick()
  const left = places?.get(placeKey())
  const looked = left && keptNode(left.place)
  if (looked) {
    follow(looked.id)
    // Its room can still be smaller than it is about to be.
    before = left
    await standAsBefore()
    return
  }
  await showTheTree(LEAST_ZOOM)
  const here = currentNode()
  if (here && flow.viewport.value.zoom <= LEAST_ZOOM + 0.001) {
    const card = boxOf(here)
    const held = { card, at: middleFor(card, FIRST_ZOOM) }
    await flow.setViewport(viewOfTree(treeBox(), flow.dimensions.value, FIRST_ZOOM, held))
  }
}

/** Whether a card is this conversation's, or the group's it stands in. */
const isCardOf = (node: GraphNode, conversation: string | null | undefined): boolean =>
  node.row.conversation === conversation ||
  node.members?.some((member) => member.row.conversation === conversation) === true
/** The conversations a card stands for: a group's members, else its own. */
const conversationsOf = (card: GraphNode): readonly string[] =>
  (card.members ?? [card]).map(({ row }) => row.conversation)
const isCurrent = (node: GraphNode): boolean => isCardOf(node, currentHere.value)

type Size = { readonly width: number; readonly height: number }

const boxOf = (node: Node): Box => ({
  ...node.position,
  width: CARD,
  height: heights.value.get(node.id) ?? UNMEASURED,
})
const treeBox = (): Box => {
  const boxes = nodes.value.map(boxOf)
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
}
/** The whole tree in the middle, also while its last cards are still being made. */
function showTheTree(leastZoom: number): Promise<boolean> {
  const size = flow.dimensions.value
  return flow.setViewport(treeInTheMiddle(size, Math.min(1, Math.max(leastZoom, zoomForAll(size)))))
}
/** The zoom that shows the whole tree in a room of this size. */
function zoomForAll({ width, height }: Size): number {
  const tree = treeBox()
  return Math.min(width / tree.width, height / tree.height) / (1 + AROUND)
}
function treeInTheMiddle({ width, height }: Size, zoom: number): ViewportTransform {
  const tree = treeBox()
  return {
    x: width / 2 - (tree.x + tree.width / 2) * zoom,
    y: height / 2 - (tree.y + tree.height / 2) * zoom,
    zoom,
  }
}
/** The current card's node, or that of the group it stands in. */
const currentNode = (): Node | undefined => {
  const current = currentHere.value ? cards.value?.find(isCurrent) : undefined
  return nodes.value.find((node) => node.id === current?.row.conversation)
}
/** The place on screen that puts `card` in the middle. */
const middleFor = (card: Box, zoom: number): { x: number; y: number } => ({
  x: (flow.dimensions.value.width - card.width * zoom) / 2,
  y: (flow.dimensions.value.height - card.height * zoom) / 2,
})

/**
 * Another time filter draws other cards, which moves the ones that stay. The current card is then
 * kept where the person saw it, or brought to the middle if it was out of view, until the new
 * reading is whole and measured, whether or not it changed a card. The Team page has no current
 * card: there the one nearest the middle is kept, if the new filter still shows it. A pan, a zoom
 * or Fit in between ends that. The zoom is kept too: a filter without cards takes the drawing down.
 */
let kept: GraphPlace | null = null
let keptMoves = 0
let currentWas: Box | null = null
/** What was drawn last: when a filter changes, the new cards are placed already. */
let drawnWas: { readonly cards: readonly GraphNode[]; readonly nodes: readonly Node[] } = {
  cards: [],
  nodes: [],
}
const filter = computed<ForestWindow | undefined>((was) =>
  pressing.value ? was : props.view?.reading?.reading.scope.window,
)

function whereItStood(card: Box | null): { x: number; y: number } | null {
  if (card === null) return null
  const { x, y, zoom } = flow.viewport.value
  const { width, height } = flow.dimensions.value
  const at = { x: card.x * zoom + x, y: card.y * zoom + y }
  const inView =
    at.x < width && at.y < height && at.x + card.width * zoom > 0 && at.y + card.height * zoom > 0
  return inView ? at : null
}

function whatToKeep(): GraphPlace {
  if (!currentHere.value) return whatIsLookedAt()
  return { of: null, at: whereItStood(currentWas), zoom: flow.viewport.value.zoom }
}

/** The card nearest the middle and where it stands. */
function whatIsLookedAt(): GraphPlace {
  const { zoom } = flow.viewport.value
  const node = nearestTheMiddle(drawnWas.nodes)
  const at = whereItStood(node ? boxOf(node) : null)
  const card = at && drawnWas.cards.find(({ row }) => row.conversation === node?.id)
  return { of: card ? conversationsOf(card) : [], at, zoom }
}

/** The kept card's node now; a card can have joined others in a group, or left them. */
function keptNode({ of }: GraphPlace): Node | undefined {
  if (of === null) return currentNode()
  const card = cards.value?.find((one) => of.some((conversation) => isCardOf(one, conversation)))
  return nodes.value.find((node) => node.id === card?.row.conversation)
}

async function keepTheCard(): Promise<void> {
  await nextTick()
  if (kept === null || pressing.value) return
  if (nodes.value.length === 0 || !flow.areNodesInitialized.value) return
  const { x, y } = flow.viewport.value
  const { zoom } = kept
  const node = keptNode(kept)
  const card = node && boxOf(node)
  const held = card ? { card, at: kept.at ?? middleFor(card, zoom) } : null
  const move = ++keptMoves
  await flow.setViewport(viewOfTree(treeBox(), flow.dimensions.value, zoom, held, { x, y }))
  if (props.view?.reading?.complete === false) return
  // A card measured again in the next frames moves its neighbours once more.
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  if (move === keptMoves) kept = null
}
let filterNoted = filter.value
watch([filter, pressing], ([now], [was, held]) => {
  if (now === was) return
  filterNoted = now
  // One that came while a hand held the drawing: the card stays where the hand left it.
  if (viewed && !held) kept ??= whatToKeep()
  before = null
})
watch(
  [nodes, () => props.view],
  () => {
    const node = currentNode()
    if (node) currentWas = boxOf(node)
    drawnWas = { cards: cards.value ?? [], nodes: nodes.value }
    void keepTheCard()
  },
  { flush: 'post', immediate: true },
)

// Another conversation, tab or page always takes this drawing down.
onBeforeUnmount(() => {
  if (!viewed) return
  // Cards that came since can have moved the view: then it is kept as it stands now.
  const [asLeft, now] = [viewAsBefore(), flow.viewport.value]
  const isStill =
    asLeft !== null &&
    Math.hypot(asLeft.x - now.x, asLeft.y - now.y) < 1 &&
    Math.abs(asLeft.zoom - now.zoom) < 0.001
  const stood = before && isStill ? before : howItStands()
  if (stood.place.at) places?.set(placeKey(), stood)
})

/** A control the keyboard reaches outside the view is brought into it. */
function bringIntoView(event: FocusEvent): void {
  const at = event.target as HTMLElement
  const view = at.closest('.vue-flow')
  if (!view || !at.closest('.vue-flow__node') || !at.matches(':focus-visible')) return
  // A frame later: an opened group scrolls its own list to it first.
  requestAnimationFrame(() => {
    if (document.activeElement !== at) return
    const box = at.getBoundingClientRect()
    const seen = view.getBoundingClientRect()
    const inside = box.left >= seen.left && box.right <= seen.right
    if (inside && box.top >= seen.top && box.bottom <= seen.bottom) return
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    const there = flow.screenToFlowCoordinate(middle)
    byHand(() => flow.setCenter(there.x, there.y, { zoom: flow.viewport.value.zoom }))
  })
}

/** The place in the drawing a person sees in the middle, or will once it opens. */
function middleInView({ width, height }: Size = flow.dimensions.value): { x: number; y: number } {
  if (!viewed) {
    const tree = treeBox()
    return currentNode()?.position ?? { x: tree.x + tree.width / 2, y: tree.y + tree.height / 2 }
  }
  const { x, y, zoom } = flow.viewport.value
  return { x: (width / 2 - x) / zoom, y: (height / 2 - y) / zoom }
}

/** The one of these a person who looks at the middle of the view sees. */
function nearestTheMiddle(among: readonly Node[], size?: Size): Node | undefined {
  const middle = middleInView(size)
  let nearest: { readonly node: Node; readonly away: number } | undefined
  for (const node of among) {
    const { x, y, width, height } = boxOf(node)
    const away = Math.hypot(x + width / 2 - middle.x, y + height / 2 - middle.y)
    if (nearest === undefined || away < nearest.away) nearest = { node, away }
  }
  return nearest?.node
}

/** Whether a card's middle is in view; an edge of it alone is not what a person looks at. */
function inSight(node: Node, { width, height }: Size = flow.dimensions.value): boolean {
  const card = boxOf(node)
  const { x, y, zoom } = flow.viewport.value
  const at = {
    x: (card.x + card.width / 2) * zoom + x,
    y: (card.y + card.height / 2) * zoom + y,
  }
  return at.x >= 0 && at.y >= 0 && at.x <= width && at.y <= height
}

/**
 * The card the view moves with until new sizes are drawn: the one a person just opened or closed, or
 * the one held when cards came, which are placed first by a guess at their height.
 */
let followed: string | null = null
function follow(id: string | null): void {
  followed = id
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (followed === id) followed = null
    }),
  )
}
/** What ends a press; a menu or another window in front can swallow the letting go. */
const LETS_GO = ['pointerup', 'pointercancel', 'contextmenu', 'blur'] as const
let letGo: ReturnType<typeof setTimeout> | undefined
function pressBegan({ button }: PointerEvent): void {
  // The right button drags nothing.
  if (button === 2) return
  const ended = (): void => {
    for (const name of LETS_GO) window.removeEventListener(name, ended)
    // The click comes after this event, and must still find its card under the pointer.
    letGo = setTimeout(() => (pressing.value = false))
  }
  clearTimeout(letGo)
  pressing.value = true
  for (const name of LETS_GO) window.addEventListener(name, ended)
}

/** Finds a card drawn before among these, also where it has joined others in a group or left them. */
function whereEachStands(now: readonly Node[]): (was: Node) => Node | undefined {
  const byId = new Map(now.map((node) => [node.id, node]))
  const cardWas = new Map(drawnWas.cards.map((card) => [card.row.conversation, card]))
  const byConversation = new Map<string, Node>()
  for (const card of cards.value ?? []) {
    const node = byId.get(card.row.conversation)
    if (node)
      for (const conversation of conversationsOf(card)) byConversation.set(conversation, node)
  }
  return ({ id }) => {
    const card = cardWas.get(id)
    const stays = card && conversationsOf(card).find((one) => byConversation.has(one))
    return byId.get(id) ?? (stays === undefined ? undefined : byConversation.get(stays))
  }
}

/** The card in this state: what a person is about to press is reached by the keyboard or pointed at. */
const cardThat = (state: ':has(:focus-visible)' | ':hover'): string | undefined =>
  flow.vueFlowRef.value?.querySelector<HTMLElement>(`.vue-flow__node${state}`)?.dataset.id

/** The card the person aims at, else the current one, while its middle is in view. */
function aimedAt(among: readonly Node[], size?: Size): string | undefined {
  const seen = (id: string | undefined) =>
    among.find((node) => node.id === id && inSight(node, size))?.id
  return (
    seen(cardThat(':has(:focus-visible)')) ??
    seen(cardThat(':hover')) ??
    seen(drawnWas.cards.find(isCurrent)?.row.conversation)
  )
}

/**
 * When cards move because others came, went or grew, the view moves with the card the person is
 * looking at: the one just pressed, else the one they aim at or the current one while its middle is
 * in view, else the one nearest the middle. A filter's hold goes first.
 */
watch(nodes, (now, was) => {
  // Drawn at its own zoom, the tree as it is now is what the next change of room begins from.
  if (before?.place.zoom === flow.viewport.value.zoom) before = null
  // This runs before a new filter's hold is noted, and must not move the view under it.
  if (!viewed || filter.value !== filterNoted || kept !== null || was.length === 0) return
  const { x, y, zoom } = flow.viewport.value
  const nodeNow = whereEachStands(now)
  const held = followed ?? aimedAt(was)
  const staying = was.filter((node) => nodeNow(node) !== undefined)
  const looked = staying.find(({ id }) => id === held) ?? nearestTheMiddle(staying)
  const to = looked && nodeNow(looked)
  if (!looked || !to) return
  const moved = { x: to.position.x - looked.position.x, y: to.position.y - looked.position.y }
  if (moved.x === 0 && moved.y === 0) return
  if (followed === null) follow(to.id)
  void flow.setViewport({ x: x - moved.x * zoom, y: y - moved.y * zoom, zoom })
})
keepFlowInStep(flow, nodes, edges, () => middleInView())

/**
 * The room for the drawing changes with the window, the panel beside it and the size of the text.
 * A tree that was in view whole stays whole, drawn smaller if need be; where it would become too
 * small to read, or was not whole, the card the person looked at stays in view. Each step is
 * reckoned from how things stood before the first, so pulling back ends where it began. A move by
 * hand is a new beginning.
 */
let before: GraphStand | null = null
watch(
  () => [flow.dimensions.value.width, flow.dimensions.value.height] as const,
  ([width, height], [widthWas, heightWas]) => {
    if (!viewed || pressing.value || kept !== null || nodes.value.length === 0) return
    // The card looked at can be gone meanwhile; then this is a new beginning.
    if (!before || !keptNode(before.place))
      before = howItStood({ width: widthWas, height: heightWas })
    void standAsBefore()
  },
)
/** Stands as in `before`, as far as the room there is now allows. */
async function standAsBefore(): Promise<void> {
  const view = viewAsBefore()
  if (view) await flow.setViewport(view)
}
function viewAsBefore(): ViewportTransform | null {
  const looked = before && keptNode(before.place)
  if (!before || !looked || !before.place.at) return null
  const size = flow.dimensions.value
  const { zoom, at } = before.place
  const roomAgain = size.width >= before.size.width && size.height >= before.size.height
  const asBefore = viewOfCard(boxOf(looked), at, ENDLESS, zoom)
  const smaller = Math.min(zoom, zoomForAll(size))
  return roomAgain || (before.whole && showsAll(asBefore, size))
    ? asBefore
    : before.whole && smaller >= Math.min(zoom, LEAST_ZOOM)
      ? treeInTheMiddle(size, smaller)
      : viewOfCard(boxOf(looked), at, size, zoom)
}
const ENDLESS: Size = { width: Infinity, height: Infinity }
function howItStands(): GraphStand {
  const size = { ...flow.dimensions.value }
  return { size, whole: showsAll(flow.viewport.value, size), place: whatIsLookedAt() }
}
function howItStood(size: Size): GraphStand {
  const { x, y, zoom } = flow.viewport.value
  const aimed = aimedAt(nodes.value, size)
  const node = nodes.value.find(({ id }) => id === aimed) ?? nearestTheMiddle(nodes.value, size)
  const card = cards.value?.find(({ row }) => row.conversation === node?.id)
  const at = node ? { x: node.position.x * zoom + x, y: node.position.y * zoom + y } : null
  const place = { of: card ? conversationsOf(card) : [], at, zoom }
  return { size, whole: showsAll({ x, y, zoom }, size), place }
}
/** Whether no part of the tree is past an edge; a pixel is lost to rounding. */
function showsAll({ x, y, zoom }: ViewportTransform, { width, height }: Size): boolean {
  const tree = treeBox()
  return (
    tree.x * zoom + x >= -1 &&
    tree.y * zoom + y >= -1 &&
    (tree.x + tree.width) * zoom + x <= width + 1 &&
    (tree.y + tree.height) * zoom + y <= height + 1
  )
}

function movedByHand(): void {
  kept = null
  before = null
}

/** A press on the zoom buttons or Fit: from then on the view is the person's. */
function byHand(move: () => Promise<boolean>): void {
  movedByHand()
  void move()
}

function pressNode(id: string): void {
  const node = cardOf.get(id)
  if (!node) return
  if (node.members) toggle(node.row.conversation)
  else emit('press', node.row)
}
const count = computed(() => {
  const view = props.view
  if (!view?.coverage.walked) return null
  if (view.reading) {
    const { reading, loaded, expected, complete } = view.reading
    if (!complete) return `Loaded ${loaded} of ${expected}`
    const admitted = reading.members.admitted.length
    if (admitted < reading.members.total) return `Newest ${admitted} of ${reading.members.total}`
    return `${admitted} ${admitted === 1 ? 'conversation' : 'conversations'}`
  }
  if (!props.current && view.coverage.cut > 0)
    return `Newest ${view.coverage.drawn} of ${view.coverage.there}`
  const total = view.rows.filter(
    (row) => row.kind === 'a-conversation' && !row.conversationRow?.context,
  ).length
  return `${total} ${total === 1 ? 'conversation' : 'conversations'}`
})

/** ⚠️ **Which nodes a person has opened out** — component-local, and forgotten with the tab. */
const opened = ref<ReadonlySet<string>>(new Set())
function toggle(conversation: string): void {
  const next = new Set(opened.value)
  if (next.has(conversation)) next.delete(conversation)
  else next.add(conversation)
  opened.value = next
  follow(cards.value?.find((node) => isCardOf(node, conversation))?.row.conversation ?? null)
}
</script>

<template>
  <section
    class="forest"
    data-cy="team-forest"
    aria-label="Who called whom"
    :aria-busy="props.pending"
  >
    <div class="graph-toolbar" data-cy="forest-toolbar">
      <slot name="filters" />
      <!-- In the count's place, and no taller than it: a line of its own would move the cards. -->
      <span
        v-if="props.error && props.view"
        class="compact-count failed"
        role="status"
        data-cy="forest-error"
      >
        <span class="words" :title="props.error">{{ props.error }}</span>
        <button type="button" @click="emit('retry')">Try again</button>
      </span>
      <span
        v-else
        class="compact-count"
        :role="props.pending ? 'status' : undefined"
        :data-cy="!props.pending && count !== null ? 'forest-drawn' : undefined"
        >{{
          props.pending
            ? props.view?.reading && !props.view.reading.complete
              ? count
              : 'Reading…'
            : count
        }}</span
      >
      <div class="zoom" role="group" aria-label="Zoom the forest">
        <button
          type="button"
          title="Zoom out"
          aria-label="Zoom out"
          data-cy="forest-zoom-out"
          @click="byHand(flow.zoomOut)"
        >
          −
        </button>
        <button
          type="button"
          title="Zoom in"
          aria-label="Zoom in"
          data-cy="forest-zoom-in"
          @click="byHand(flow.zoomIn)"
        >
          +
        </button>
        <button
          type="button"
          title="Show the whole forest"
          data-cy="forest-fit"
          @click="byHand(() => showTheTree(SMALLEST_ZOOM))"
        >
          Fit
        </button>
      </div>
    </div>

    <p v-if="props.error && !props.view" class="quiet" role="status" data-cy="forest-error">
      {{ props.error }} <button type="button" @click="emit('retry')">Try again</button>
    </p>
    <LoadingCards
      v-else-if="props.view === null && props.pending"
      :count="1"
      data-cy="forest-loading"
    />
    <p v-else-if="props.view === null" class="quiet" data-cy="forest-not-read">
      Conversation details unavailable.
    </p>
    <template v-else>
      <!-- 🔴 **The forest, on Vue Flow** (2026-09-30) — pan, zoom and fit inside this box, never the
           page; the placement is `forest-layout.ts`'s, the lines are Vue Flow's. -->
      <div
        v-if="cards && cards.length"
        class="flow"
        data-cy="forest-rows"
        @focusin="bringIntoView"
        @pointerdown.capture="pressBegan"
      >
        <!-- Handle a single press through Vue Flow's node click listener. Without a listener, a non-draggable, non-selectable node gets `pointer-events: none`, causing card clicks to pan the canvas instead. -->
        <VueFlow
          :id="flowId"
          :nodes-draggable="false"
          :nodes-connectable="false"
          :elements-selectable="false"
          :nodes-focusable="false"
          :edges-focusable="false"
          :disable-keyboard-a11y="true"
          :zoom-on-scroll="false"
          :pan-on-scroll="true"
          :zoom-on-double-click="false"
          :min-zoom="SMALLEST_ZOOM"
          :max-zoom="1.5"
          @nodes-change="measured"
          @nodes-initialized="drawn"
          @move-start="({ event }) => event && movedByHand()"
          @node-click="({ node }) => pressNode(node.id)"
        >
          <template #node-agent="{ id }">
            <template v-for="node in cardAt(id)" :key="node.row.key">
              <div
                class="node"
                :class="{ 'context-parent': node.row.conversationRow?.context }"
                :data-context="node.row.conversationRow?.context ? 'parent' : undefined"
                :style="{ width: `${CARD}px` }"
              >
                <Handle type="target" :position="Position.Left" :connectable="false" />
                <ForestGroupCard
                  v-if="node.members"
                  :node="node"
                  :here="isCurrent(node)"
                  :opened="opened.has(node.row.conversation)"
                  :current="props.current"
                  :opened-members="opened"
                  :counts-files="props.countsFiles"
                  @toggle="toggle(node.row.conversation)"
                  @toggle-member="(conversation) => toggle(conversation)"
                  @press="(row) => emit('press', row)"
                  @files="(on) => emit('files', on)"
                />
                <ForestCard
                  v-else
                  :node="node"
                  :here="isCurrent(node)"
                  :opened="opened.has(node.row.conversation)"
                  :counts-files="props.countsFiles"
                  @files="(on) => emit('files', on)"
                  @toggle="toggle(node.row.conversation)"
                />
                <Handle type="source" :position="Position.Right" :connectable="false" />
              </div>
            </template>
          </template>
        </VueFlow>
        <!-- ⚑ **Zoom and fit, beside the drawing** — a trackpad pinch zooms too. -->
      </div>

      <!-- ⚑ **A read that ANSWERED and found nothing** — and it is not the same as not having read. -->
      <p v-else class="quiet" data-cy="forest-empty">
        {{ props.current ? 'Not in this view.' : 'No conversations in this period.' }}
      </p>

      <p v-if="!props.view.coverage.walked" class="quiet" data-cy="forest-not-walked">
        {{ props.view.coverage.covers }}
      </p>
      <p v-if="props.view.coverage.short" class="bb-note-box" data-cy="forest-rows-unread">
        <strong>{{ ROWS_UNREAD_LEAD }}</strong> {{ props.view.coverage.short }}
      </p>
      <p v-if="props.view.coverage.waitsShort" class="bb-note-box" data-cy="forest-waits-unread">
        <strong>{{ ROWS_UNREAD_LEAD }}</strong> {{ props.view.coverage.waitsShort }}
      </p>
    </template>
  </section>
</template>

<style scoped>
/* ⚑ **Declarations copied from `WorkingTogether.vue` and `SessionPanel.vue`, never their class
   names** — scoped styles are per-component and a shared name shares nothing
   (`a-scoped-class-matches-nothing-in-another-component`). */
.forest {
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: var(--space-4);
}

.quiet {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
}

.graph-toolbar {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--space-4);
}

.compact-count {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--type-caption);
  white-space: nowrap;
}

/* Only the room the filters leave, so that they keep their one row. */
.compact-count.failed {
  display: flex;
  min-width: 6em;
  flex: 1 1 0;
  justify-content: flex-end;
  color: var(--muted);
  gap: var(--space-2);
}
.compact-count.failed .words {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
}
.compact-count.failed button {
  flex: none;
  padding-block: 0;
}

.context-parent {
  opacity: 0.55;
}
.context-parent:hover,
.context-parent:focus-within {
  opacity: 1;
}

/* 🔴 **The drawing's own box** (2026-09-30) — Vue Flow pans and zooms inside it; ⛔ never the page.
   ⚠️ Vue Flow needs a box with a height: a page gets a tall one, the Graph tab the whole column. */
.flow {
  position: relative;
  height: auto;
  min-width: 0;
  min-height: 0;
  flex: 1;
  border: 0;
  border-radius: 0;
  background: var(--wash-1);
}

/* ⚑ The lines, in the app's strong hairline; dashed and moving while the parent waits on the child. */
.flow :deep(.vue-flow__edge-path) {
  stroke: var(--line-strong);
  stroke-width: 1.5;
}

/* ⚑ The handles are where a line meets a card — nothing a person connects, so nothing drawn. */
.flow :deep(.vue-flow__handle) {
  width: 1px;
  min-width: 0;
  height: 1px;
  min-height: 0;
  border: 0;
  background: transparent;
  pointer-events: none;
}

.node {
  display: flex;
}

/* ⚑ **The conversation a person is in**, outlined in the accent. */

.zoom {
  flex-shrink: 0;
  display: flex;
  overflow: hidden;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
}

.zoom button {
  min-width: 26px;
  height: 24px;
  padding: 0 var(--space-3);
  border: 0;
  background: none;
  color: var(--text-soft);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
}

.zoom button + button {
  border-left: var(--border-width) solid var(--line);
}

.zoom button:hover {
  background: var(--wash-3);
}
</style>
