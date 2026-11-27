import { describe, expect, it } from 'vitest'
import { forestView, type ForestView } from '../src/renderer/src/lib/the-forest'
import { forestNodes, waitsOnIt, type GraphNode } from '../src/renderer/src/lib/forest-graph'
import { rightwardForest } from '../src/renderer/src/lib/forest-layout'
import { OPEN_IN_ANOTHER_WINDOW } from '../src/renderer/src/lib/taking-over'
import {
  STANDING_LABEL,
  standingOf,
  type AgentFacets,
  type RailSays,
} from '../src/renderer/src/lib/agent-state'
import type { ForestNode, TheWholeForest } from '../src/shared/the-whole-forest'

/**
 * *Who called whom*, drawn as generations: the graph groups conversations and successive
 * generations left to right.
 *
 * This file covers what can be decided without a screen: the placement (`forest-graph.ts` and `forest-layout.ts`), the
 * one fact about where each node is, and the live plate a held conversation wears. What a person
 * sees (pixels, the press reaching its act, the ring following a reopen without a remount) is
 * `test/dom/who-called-whom-as-generations.dom.test.ts`.
 */

const NOW = 1_800_000_000_000

const conv = (id: string, parent: string | null, over: Record<string, unknown> = {}): ForestNode =>
  ({
    node: 'a-conversation',
    conversation: id,
    under: parent === null ? { is: 'the-person' } : { is: 'a-conversation', conversation: parent },
    identity: id.replace('sess_', ''),
    provider: 'claude',
    status: 'idle',
    running: 'not-running',
    standsInFor: [],
    inItsPlace: null,
    startedAt: NOW - 60_000,
    updatedAt: NOW - 1_000,
    ...over,
  }) as ForestNode

const task = (holder: string, id: string, number: number): ForestNode =>
  ({
    node: 'a-task',
    under: { is: 'a-conversation', conversation: holder },
    givenBy: { is: 'the-person' },
    work: {
      piece: id,
      label: `W1.${String(number)}`,
      title: `request ${id}`,
      from: null,
      fromIdentity: null,
      to: holder,
      toIdentity: holder.replace('sess_', ''),
      state: 'working',
      givenAt: NOW - 30_000,
      endedAt: null,
    },
  }) as unknown as ForestNode

const forestOf = (rows: readonly ForestNode[]): TheWholeForest =>
  ({
    readAt: NOW,
    nodes: {
      rows,
      walk: 'every-conversation-this-app-placed',
      ledgers: rows.filter((r) => r.node === 'a-conversation').length,
      rowsUnread: 0,
    },
    conversations: rows.filter((r) => r.node === 'a-conversation').length,
    heldByNoAgent: 0,
  }) as unknown as TheWholeForest

const viewOf = (
  rows: readonly ForestNode[],
  over: { held?: readonly string[]; said?: ReadonlyMap<string, RailSays> | null } = {},
): ForestView =>
  forestView({
    forest: forestOf(rows),
    atWork: null,
    waits: null,
    identities: null,
    held: new Set(over.held ?? []),
    ...(over.said === undefined ? {} : { said: over.said }),
  })!

/**
 * The fixture has two BroBot conversations; the second starts Ana, Anh, and Ada, and Ada
 * starts Amara and Ali. Tasks are interleaved in fold order, so a task appearing after a
 * child’s row must not be attributed to the parent.
 */
const FAMILY: ForestNode[] = [
  conv('sess_b1', null, { running: 'in-a-window' }),
  conv('sess_b2', null),
  conv('sess_ana', 'sess_b2'),
  task('sess_ana', 'task_ana1', 1),
  task('sess_ana', 'task_ana2', 2),
  conv('sess_anh', 'sess_b2'),
  task('sess_anh', 'task_anh1', 1),
  conv('sess_ada', 'sess_b2'),
  task('sess_ada', 'task_ada1', 1),
  conv('sess_amara', 'sess_ada'),
  task('sess_amara', 'task_amara3', 3),
  conv('sess_ali', 'sess_ada'),
  task('sess_ali', 'task_ali2', 2),
  task('sess_ali', 'task_ali5', 5),
]

const nodeOf = (nodes: readonly GraphNode[], id: string): GraphNode => {
  const found = nodes.find((node) => node.row.conversation === id)
  expect(found, `${id} is not in the graph`).toBeDefined()
  return found!
}

// The sizes TeamForest passes to the layout: a card's width, the gap between generations, the
// gutter between siblings, and the height a card has before it is measured.
const CARD = 192
const BAND = 48
const GUTTER = 16
const UNMEASURED = 96

const placed = (nodes: readonly GraphNode[], heights: ReadonlyMap<string, number> = new Map()) =>
  rightwardForest(nodes, heights, CARD, BAND, GUTTER, UNMEASURED)

const generationsOf = (nodes: readonly GraphNode[]): string[][] =>
  nodes.reduce<string[][]>((rows, node) => {
    ;(rows[node.generation] ??= []).push(node.row.conversation)
    return rows
  }, [])

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §1 · the placement
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§1 · generations, left to right, each parent before its children', () => {
  it('🔴 generation 1 is what a person started; generation n+1 what n started — the person’s family', () => {
    const cards = forestNodes(viewOf(FAMILY))
    expect(generationsOf(cards)).toEqual([
      ['sess_b1', 'sess_b2'],
      ['sess_ana', 'sess_anh', 'sess_ada'],
      ['sess_amara', 'sess_ali'],
    ])
    // ⚑ each node knows its parent, and the parent is one generation earlier
    for (const node of cards) {
      if (node.generation === 0) expect(node.parent).toBeNull()
      else expect(nodeOf(cards, node.parent!).generation).toBe(node.generation - 1)
    }
  })

  it('🔴 each generation is one column, one band to the right of the last — measured, not assumed', () => {
    const cards = forestNodes(viewOf(FAMILY))
    const at = placed(cards)
    for (const node of cards) {
      expect(at.get(node.row.conversation)!.x, node.row.conversation).toBe(
        node.generation * (CARD + BAND),
      )
    }
  })

  it('⛔ the CONTROL — siblings share a column and never overlap, and an only child is level with its parent', () => {
    const heights = new Map([['sess_ana', 150]])
    const cards = forestNodes(viewOf(FAMILY))
    const at = placed(cards, heights)
    const height = (id: string): number => heights.get(id) ?? UNMEASURED
    const column = ['sess_ana', 'sess_anh', 'sess_ada'].map((id) => ({ id, ...at.get(id)! }))
    expect(new Set(column.map((one) => one.x)).size).toBe(1)
    const ordered = [...column].sort((a, b) => a.y - b.y)
    for (let i = 1; i < ordered.length; i += 1) {
      const above = ordered[i - 1]!
      // ⚑ the gutter is the whole gap: a taller card pushes the next one down by exactly its height
      expect(ordered[i]!.y - (above.y + height(above.id)), ordered[i]!.id).toBe(GUTTER)
    }
    const only = forestNodes(viewOf([conv('sess_p', null), conv('sess_only', 'sess_p')]))
    const both = placed(only)
    expect(both.get('sess_only')!.y).toBe(both.get('sess_p')!.y)
  })

  it('🔴 a card measured taller makes room — live sizing moves its neighbours, never its column', () => {
    const cards = forestNodes(viewOf(FAMILY))
    const before = placed(cards)
    const after = placed(cards, new Map([['sess_ana', 240]]))
    const ids = ['sess_ana', 'sess_anh', 'sess_ada']
    const extent = (at: typeof before, ana: number): number =>
      Math.max(...ids.map((id) => at.get(id)!.y + (id === 'sess_ana' ? ana : UNMEASURED))) -
      Math.min(...ids.map((id) => at.get(id)!.y))
    // ⚑ the column grows by exactly what the card grew by
    expect(extent(after, 240) - extent(before, UNMEASURED)).toBe(240 - UNMEASURED)
    for (const node of cards) {
      expect(after.get(node.row.conversation)!.x, node.row.conversation).toBe(
        before.get(node.row.conversation)!.x,
      )
    }
  })

  it('🔴 each task stays on the conversation that HOLDS it — never on its parent', () => {
    const cards = forestNodes(viewOf(FAMILY))
    const tasksOf = (id: string): string[] => nodeOf(cards, id).tasks.map((row) => row.key)
    expect(tasksOf('sess_ana')).toEqual(['task_ana1', 'task_ana2'])
    expect(tasksOf('sess_ada')).toEqual(['task_ada1'])
    expect(tasksOf('sess_ali')).toEqual(['task_ali2', 'task_ali5'])
    expect(tasksOf('sess_b2')).toEqual([])
    // ⚑ none lost, none doubled
    const drawn = cards.flatMap((node) => node.tasks.map((row) => row.key))
    expect(drawn.sort()).toEqual(
      FAMILY.filter((row) => row.node === 'a-task')
        .map((row) => (row.node === 'a-task' ? row.work.piece : ''))
        .sort(),
    )
  })

  it('⚑ one line per child — every card that has a parent, and that parent is drawn', () => {
    const cards = forestNodes(viewOf(FAMILY))
    const children = cards.filter((node) => node.parent !== null)
    expect(children).toHaveLength(5)
    for (const child of children) expect(nodeOf(cards, child.parent!)).toBeDefined()
  })

  it('⛔ depth is unbounded — a chain of 3,000 folds without a stack a person’s data could overflow', () => {
    // ⚠️ **Through the FOLD** — the fold's own comment said *iterative* while it recursed, and this
    // chain is what found it (`668`). The bound today is 500.
    const chain = Array.from({ length: 3000 }, (_, i) =>
      conv(`sess_${i}`, i === 0 ? null : `sess_${i - 1}`),
    )
    const view = viewOf(chain)
    expect(view.rows.map((row) => row.depth)).toEqual(chain.map((_, i) => i))
    const cards = forestNodes(view)
    expect(cards).toHaveLength(3000)
    expect(cards[2999]!.generation).toBe(2999)
    expect(cards[2999]!.parent).toBe('sess_2998')
  })

  it('⚑ the fold’s order is PRE-order — a parent, its tasks, then each child’s whole family in turn', () => {
    expect(viewOf(FAMILY).rows.map((row) => row.key)).toEqual([
      'sess_b1',
      'sess_b2',
      'sess_ana',
      'task_ana1',
      'task_ana2',
      'sess_anh',
      'task_anh1',
      'sess_ada',
      'task_ada1',
      'sess_amara',
      'task_amara3',
      'sess_ali',
      'task_ali2',
      'task_ali5',
    ])
  })

  it('⚑ an empty reading is an empty graph — never a throw', () => {
    expect(forestNodes(viewOf([]))).toEqual([])
    expect(placed([]).size).toBe(0)
  })

  it('⚠️ a conversation whose starter this reading did not draw is in the FIRST generation, and says so', () => {
    const view = viewOf([
      conv('sess_orphan', null, {
        under: { is: 'a-conversation-this-reading-did-not-draw', conversation: 'sess_gone' },
      }),
    ])
    const node = nodeOf(forestNodes(view), 'sess_orphan')
    expect(node.generation).toBe(0)
    expect(node.row.conversationRow?.parentNotDrawn).toBe('sess_gone')
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §2 · every node presses what the rest of the app presses
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§2 · where the conversation IS — the one fact a node says', () => {
  /**
   * 🔴 **668 handed each node a gesture off its running state and this window's `held`** — open,
   * take over, show, or none. ⚑ **D-017b** — every node presses the one open, so what the fold
   * still hands a node from those two inputs is the one fact a person acts on: another window has
   * it open, and a message from here would be refused there (`openElsewhere`).
   */
  it('🔴 the fold says another window has it open — and only of the one another window holds', () => {
    const view = viewOf(
      [
        conv('sess_closed', null, { running: 'not-running' }),
        conv('sess_unwatched', null, { running: 'unwatched' }),
        conv('sess_mine', null, { running: 'in-a-window' }),
        conv('sess_theirs', null, { running: 'in-a-window' }),
      ],
      { held: ['sess_mine'] },
    )
    const row = (id: string) => view.rows.find((one) => one.conversation === id)?.conversationRow
    for (const id of ['sess_closed', 'sess_unwatched', 'sess_mine']) {
      expect(row(id)?.elsewhere, id).toBe(false)
      expect(row(id)?.whereSays, id).toBeNull()
    }
    // ⚑ **The one that differs**, so the loop above compared something.
    expect(row('sess_theirs')?.elsewhere).toBe(true)
    expect(row('sess_theirs')?.whereSays).toBe(OPEN_IN_ANOTHER_WINDOW)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §3 · the plate of a conversation this window holds is its own record
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§3 · the rail’s plate — the person’s dotted ring, and UI-004’s one word table', () => {
  const idle: AgentFacets = { doing: 'idle', being: 'live' }

  it('🔴 a reopened conversation the poll has not caught up with draws the RAIL’s plate and word', () => {
    // ⚑ the poll's answer, as it stood when he came back: running, and not yet named by a reading
    const rows = [conv('sess_ada', null, { running: 'in-a-window' }), task('sess_ada', 't1', 1)]
    const stale = viewOf(rows)
    expect(stale.rows[0]!.facets.doing, 'the premise: the poll alone draws the dashed ring').toBe(
      'unknown',
    )
    expect(stale.rows[0]!.says).toBe(STANDING_LABEL[standingOf(stale.rows[0]!.facets)])
    const railed = viewOf(rows, {
      held: ['sess_ada'],
      said: new Map([['sess_ada', { facets: idle, word: 'idle' }]]),
    })
    // ⛔ `toBe` — the rail row's own facets, never a copy that happens to agree
    expect(railed.rows[0]!.facets).toBe(idle)
    // ⚑ UI-004 · the rail's word, not the forest's own table
    expect(railed.rows[0]!.says).toBe('idle')
    // ⚑ and the task row under it carries them — a view-model fact, drawn by no plate since `668`
    expect(railed.rows[1]!.facets).toBe(idle)
  })

  it('⛔ a rail on screen that does not name a conversation draws it faceless and wordless — no rail, the poll', () => {
    const rows = [conv('sess_ada', null, { running: 'in-a-window' })]
    const unnamed = viewOf(rows, { said: new Map([['sess_ali', { facets: idle, word: 'idle' }]]) })
    expect(unnamed.rows[0]!.facets).toEqual({})
    expect(unnamed.rows[0]!.says).toBeNull()
    // ⚑ The pair, one fact over: no rail on screen at all, and the poll answers as before.
    for (const said of [undefined, null]) {
      const polled = viewOf(rows, said === undefined ? {} : { said })
      expect(polled.rows[0]!.facets.doing).toBe('unknown')
      expect(polled.rows[0]!.says).toBe(STANDING_LABEL[standingOf(polled.rows[0]!.facets)])
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §5 · UI-004 · a line is dashed while the parent waits on the child
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§5 · UI-004 · a line is dashed while the parent holds an open piece it gave that child', () => {
  /** ⚑ A piece held by `holder`, given by `giver` (a conversation), in `state`. */
  const gave = (holder: string, giver: string, piece: string, state: string): ForestNode =>
    ({
      node: 'a-task',
      under: { is: 'a-conversation', conversation: holder },
      givenBy: { is: 'a-conversation', conversation: giver },
      work: {
        piece,
        label: `W${piece}`,
        title: piece,
        from: giver,
        fromIdentity: null,
        to: holder,
        toIdentity: null,
        state,
        givenAt: 1,
        endedAt: null,
      },
    }) as unknown as ForestNode

  const nodesOf = (rows: readonly ForestNode[]): Map<string, GraphNode> =>
    new Map(forestNodes(viewOf(rows)).map((node) => [node.row.conversation, node] as const))

  const family = (state: string): ForestNode[] => [
    conv('sess_boss', null),
    conv('sess_bro', 'sess_boss'),
    conv('sess_ana', 'sess_bro'),
    conv('sess_arjun', 'sess_bro'),
    conv('sess_rui', 'sess_boss'),
    gave('sess_bro', 'sess_boss', '1.0', 'working'),
    gave('sess_ana', 'sess_bro', '1.1', state),
    // ⛔ Rui holds a piece BroBot gave him — and BroBot is not his parent.
    gave('sess_rui', 'sess_bro', '1.3', 'working'),
  ]

  it('🔴 dashed for a child holding an open piece its PARENT gave — solid for one holding none, or one given by another', () => {
    const nodes = nodesOf(family('working'))
    expect(waitsOnIt(nodes.get('sess_bro')!)).toBe(true)
    expect(waitsOnIt(nodes.get('sess_ana')!)).toBe(true)
    expect(waitsOnIt(nodes.get('sess_arjun')!)).toBe(false)
    expect(waitsOnIt(nodes.get('sess_rui')!)).toBe(false)
    // ⛔ A root has no parent to wait on it.
    expect(waitsOnIt(nodes.get('sess_boss')!)).toBe(false)
  })

  it('⚑ …every piece it holds counts, not only the three a card shows — and a person’s piece never dashes its parent’s line', () => {
    // ⚑ Ana holds BroBot's open W1.1 first, then three newer pieces from others, all answered.
    const many = [
      ...family('working'),
      gave('sess_ana', 'sess_boss', '2.1', 'answered'),
      gave('sess_ana', 'sess_boss', '2.2', 'answered'),
      gave('sess_ana', 'sess_boss', '2.3', 'answered'),
    ]
    expect(nodesOf(many).get('sess_ana')!.tasks).toHaveLength(4)
    expect(waitsOnIt(nodesOf(many).get('sess_ana')!)).toBe(true)
    // ⛔ Arjun holds an open piece a PERSON gave him: nobody on the line above waits on it.
    const person = {
      ...gave('sess_arjun', 'sess_bro', '9.1', 'working'),
      givenBy: { is: 'the-person' },
    } as unknown as ForestNode
    expect(waitsOnIt(nodesOf([...family('working'), person]).get('sess_arjun')!)).toBe(false)
  })

  it('⚑ …open means open: a stalled piece still dashes, an answered one does not', () => {
    expect(waitsOnIt(nodesOf(family('stalled')).get('sess_ana')!)).toBe(true)
    expect(waitsOnIt(nodesOf(family('answered')).get('sess_ana')!)).toBe(false)
  })
})
