import { defineComponent, h, ref, nextTick } from 'vue'
import { expect } from 'vitest'
import type { LedgerWalk, LedgerWalkKind } from '../../src/shared/question-contracts'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { type RailSays } from '../../src/renderer/src/lib/agent-state'
import { DRAWER_W_MIN } from '../../src/renderer/src/lib/drawer'
import type { AgentIdentity } from '../../src/shared/runtime-ipc'
import type { SpawnEdge, WhoCalledWhom, WorkEdge } from '../../src/shared/who-called-whom'
import { forestDrawn, viewFromWhoCalled } from './forest-fixture'
import type { WhatIsBeingDone } from '../../src/shared/what-is-being-done'
import { META, drawerProps, mount, unmountAll, type Mounted } from './harness'
import { anIdentity } from './identity-fixture'

/**
 * The shared fixture for the who-called-whom picture suites: the reading, its edges, and the drawer
 * mounted beside the graph.
 */

export function cleanUp(): void {
  unmountAll()
  // ⛔ **The channel is a window-level singleton**, so a reading left behind would be the next
  // test's premise. ⚠️ Reset to the cold state rather than to an empty band — they are different
  // facts and this file asserts about both.
  screenFacts().update({ reading: null, goTo: null, railSays: null })
}

/** ⚑ A stable instant, so every age below is a fact about the fixture rather than about the clock. */
export const NOW = Date.now()

export const identity = (slug: string, displayName: string | null = null): AgentIdentity =>
  anIdentity(slug, { displayName, createdAt: NOW - 86_400_000 })

export const spawn = (over: Partial<SpawnEdge> = {}): SpawnEdge => ({
  conversation: 'sess_child',
  identity: 'worker',
  provider: 'claude',
  running: 'unwatched',
  ...over,
})

export const edge = (over: Partial<WorkEdge> = {}): WorkEdge => ({
  piece: 'work_one',
  label: 'W1.4',
  title: 'read the brief and report',
  from: META.sessionId,
  fromIdentity: 'default',
  to: 'sess_child',
  toIdentity: 'worker',
  state: 'working',
  givenAt: NOW - 120_000,
  endedAt: null,
  ...over,
})

/**
 * The piece a parent gave this conversation, two minutes before {@link NOW}: what the agent-card
 * suites start from and override.
 */
export const incoming = (over: Partial<WorkEdge> = {}): WorkEdge =>
  edge({
    piece: 'work_63',
    label: 'W63',
    title: 'Inspect the window states',
    from: 'sess_parent',
    fromIdentity: 'brobot',
    to: META.sessionId,
    toIdentity: 'inspector',
    ...over,
  })

/**
 * The strip’s `<li>` elements draw one chip per agent, with a small plate and name, side by
 * side.
 */
export const agentRows = (strip: HTMLElement): HTMLElement[] => [
  ...strip.querySelectorAll<HTMLElement>(':scope > li'),
]

/**
 * A graph piece is drawn on the card of the conversation holding it. The right panel shows
 * only the current agent’s card; the Graph tab shares the Team page’s forest.
 */
export const rowOf = (line: Element): HTMLElement | null =>
  line.closest<HTMLElement>('[data-kind="a-conversation"]')

/** Each recipient card is available after the fixture opens its same-agent groups. */
export function kidIn(m: Mounted, conversation: string): HTMLElement {
  return m.q(`forest-row-${conversation}`)
}

/** ⚑ **The pieces drawn on one agent's card**, in the card's order. */
export const piecesOn = (card: HTMLElement): HTMLElement[] => [
  ...card.querySelectorAll<HTMLElement>('[data-kind="a-task"]'),
]

/** ⚑ **The pieces this conversation GAVE** — on the cards of the ones holding them, never its own. */
export const given = (m: { graph: Mounted }): HTMLElement[] =>
  [...m.graph.host.querySelectorAll<HTMLElement>('[data-kind="a-task"]')].filter(
    (row) => row.dataset.conversation !== META.sessionId,
  )

export const walk = <Row>(
  rows: readonly Row[],
  kind: LedgerWalkKind,
  over: Partial<LedgerWalk<Row>> = {},
): LedgerWalk<Row> => ({ rows, walk: kind, ledgers: rows.length, rowsUnread: 0, ...over })

export const answer = (over: Partial<WhoCalledWhom> = {}): WhoCalledWhom => ({
  conversation: META.sessionId,
  parent: null,
  children: walk<SpawnEdge>([], 'every-conversation-this-one-spawned'),
  workGivenOut: walk<WorkEdge>([], 'every-conversation-this-one-gave-work-to'),
  workTakenIn: walk<WorkEdge>([], 'every-piece-of-work-this-one-was-given'),
  readAt: NOW,
  ...over,
})

export interface Shown {
  read: WhoCalledWhom | null
  answered?: boolean
  identities?: readonly AgentIdentity[] | null
  /** ⚑ Absent ⇒ no screen above the drawer, so the band draws no press at all. */
  press?: string[]
  /**
   * ⚑ **632 · what each running conversation was last told it is doing**, or absent for a band that
   * has no such reading — which is the state every case written before `632` is in.
   */
  atWork?: WhatIsBeingDone | null
  width?: number
  /** ⚑ The main panel's width for the graph — a wide column unless a test measures a narrow one. */
  graphWidth?: number
  /** ⚑ **UI-004 · the rail's rows**, so a chip says its state word — absent is no rail on screen. */
  rail?: ReadonlyMap<string, RailSays>
}

/** Read the drawer and graph together, following whichever surface draws each fact. */
function beside(drawer: Mounted, graph: Mounted): Mounted & { drawer: Mounted; graph: Mounted } {
  return {
    ...drawer,
    drawer,
    graph,
    q(cy: string): HTMLElement {
      const el =
        drawer.host.querySelector<HTMLElement>(`[data-cy="${cy}"]`) ??
        graph.host.querySelector<HTMLElement>(`[data-cy="${cy}"]`)
      expect(el, `nothing with data-cy="${cy}" is in the DOM`).not.toBeNull()
      return el!
    },
    all: (cy: string): HTMLElement[] => [...drawer.all(cy), ...graph.all(cy)],
  }
}

export async function show(over: Shown) {
  screenFacts().update({
    reading:
      over.read === null
        ? null
        : {
            conversation: META.sessionId,
            read: over.read,
            answered: over.answered ?? true,
            atWork: over.atWork ?? null,
          },
    goTo: over.press ? (conversation) => over.press!.push(conversation) : null,
    railSays: over.rail ?? null,
  })
  const tab = ref<'open' | 'work'>('work')
  const drawer = mount(
    defineComponent(
      () => () =>
        h(SessionDrawer as never, {
          ...drawerProps({ tab: tab.value, identities: over.identities ?? null }),
          'onUpdate:tab': (id: 'open' | 'work') => {
            tab.value = id
          },
        }),
    ),
    {},
    {
      width: over.width ?? DRAWER_W_MIN,
      height: 900,
    },
  )
  const graph = mount(
    TeamForest,
    {
      view:
        over.read === null
          ? null
          : viewFromWhoCalled(over.read, over.identities ?? null, META.sessionId),
      current: META.sessionId,
    },
    { width: over.graphWidth ?? 1000, height: 900 },
  )
  await forestDrawn()
  for (const toggle of graph.all('forest-group-toggle')) toggle.click()
  await forestDrawn()
  return {
    ...beside(drawer, graph),
    async select(id: 'open' | 'work') {
      drawer.q('drawer-tab-' + id).click()
      // Agent reads its tasks when it is opened, so they land a moment after the press.
      await new Promise((done) => setTimeout(done, 0))
      await nextTick()
      expect(drawer.q('drawer-tab-' + id).getAttribute('aria-selected')).toBe('true')
    },
  }
}
