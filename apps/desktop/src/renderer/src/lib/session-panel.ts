import {
  NEEDING_NOUN,
  NEEDINGS,
  subAgentFacets,
  summonsAttention,
  workflowRunFacets,
  type AgentFacets,
  type Needing,
} from './agent-state'
import { BACKGROUND_WORD } from './background-work'
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
import { pathTail } from '../../../shared/path-tail'
import { cardHomes, isAwaitingAnswer, type PlanItem, type TranscriptState } from './transcript'

/** Project the open panel from the transcript so both views settle a card from the same event. */

/**
 * Match panel priority: a permission outranks a question and ends the scan. For hot paths, use
 * TranscriptState.pending, which the fold maintains without rescanning the items.
 */
export function pendingKind(state: TranscriptState): 'permission' | 'question' | null {
  let question = false
  for (let index = state.items.length - 1; index >= 0; index--) {
    const item = state.items[index]!
    if (!isAwaitingAnswer(item)) continue
    if (item.kind === 'permission') return 'permission'
    if (item.kind === 'userInput') question = true
  }
  return question ? 'question' : null
}

export interface PanelEntry {
  /** Distinct within its section — the list renders on this. */
  key: string
  /** The transcript item to scroll to; a card is answered there, not in the panel. */
  itemId: string
  title: string
  /** The second line. Empty when there is nothing more to say — never filled with a guess. */
  detail: string
  facets?: AgentFacets
}

/** An image with no path stays in the transcript but is left out of this index. */
export interface PanelAsset {
  key: string
  itemId: string
  path: string
  name: string
  prompt?: string
}

interface PanelTodo {
  itemId: string
  steps: PlanItem['steps']
  done: number
  note?: string
}

export interface SessionPanel {
  questions: PanelEntry[]
  permissions: PanelEntry[]
  agents: PanelEntry[]
  assets: PanelAsset[]
  /** A workflow's agents are drawn under its tool row, not listed here. */
  workflows: PanelEntry[]
  todo: PanelTodo | null
  /**
   * Only open permissions and questions count: running agents, workflows and
   * checklists are busy, not blocked on you.
   */
  waiting: number
  /** Waiting cards this app never routed. */
  unrouted: number
  /** Assets, background work and schedules do not count. */
  empty: boolean
  stillRunning: boolean
  /** False when background work is known only by its dropped count. */
  runningNamed: boolean
  scheduled: boolean
}

function orList(words: readonly string[]): string {
  const last = words[words.length - 1]
  // Returns a word so an empty set still makes a sentence.
  if (last === undefined) return 'nothing'
  if (words.length === 1) return last
  return `${words.slice(0, -1).join(', ')} or ${last}`
}

export const WHAT_THIS_COLUMN_COUNTS: readonly Needing[] = NEEDINGS.filter(summonsAttention)

/** Says "on a card here" because a question asked in prose has no card. */
export const NOTHING_OPEN_HEAD = `No ${orList(
  WHAT_THIS_COLUMN_COUNTS.map((needing) => NEEDING_NOUN[needing]),
)} are on a card here`

export const PANEL_EMPTY_WORDS = {
  quiet: {
    head: NOTHING_OPEN_HEAD,
    // Given work is on the Work tab, not here.
    body: 'Running sub-agents, workflows and checklists also show here.',
  },
  running: {
    head: NOTHING_OPEN_HEAD,
    body: `Work ${BACKGROUND_WORD.running} is listed above the composer.`,
  },
  /** Report work without pointing to a list when the provider supplied no listable rows. */
  unnamed: {
    head: NOTHING_OPEN_HEAD,
    body: `Background work is ${BACKGROUND_WORD.running}. No details.`,
  },
  /** A schedule may be known only by its dropped count, so this promises no rows. */
  scheduled: {
    head: NOTHING_OPEN_HEAD,
    body: 'This conversation has work scheduled — the schedule is above the composer.',
  },
  gaveWork: {
    head: NOTHING_OPEN_HEAD,
    body: 'Given work is on the “Work” tab.',
  },
} as const

/** gaveWork comes from the caller: this conversation's items cannot show it. */
export function panelEmptyWords(
  panel: Pick<SessionPanel, 'stillRunning' | 'runningNamed' | 'scheduled'>,
  gaveWork = false,
): {
  head: string
  body: string
} {
  if (panel.stillRunning) {
    return panel.runningNamed ? PANEL_EMPTY_WORDS.running : PANEL_EMPTY_WORDS.unnamed
  }
  if (panel.scheduled) return PANEL_EMPTY_WORDS.scheduled
  return gaveWork ? PANEL_EMPTY_WORDS.gaveWork : PANEL_EMPTY_WORDS.quiet
}

export function sessionPanel(state: TranscriptState): SessionPanel {
  const questions: PanelEntry[] = []
  let unrouted = 0
  const permissions: PanelEntry[] = []
  /**
   * The last plan item, not state.planId: planId is cleared when a turn ends,
   * but that plan still stands.
   */
  let plan: PlanItem | null = null
  const assets: PanelAsset[] = []

  for (const item of state.items) {
    if (item.kind === 'plan') plan = item
    if (item.kind === 'image' && item.path) {
      assets.push({
        key: item.id,
        itemId: item.id,
        path: item.path,
        name: pathTail(item.path),
        ...(item.prompt ? { prompt: item.prompt } : {}),
      })
    }
    if (!isAwaitingAnswer(item)) continue
    if ((item.kind === 'permission' || item.kind === 'userInput') && item.routed !== true)
      unrouted++
    if (item.kind === 'permission') {
      permissions.push({
        key: item.id,
        itemId: item.id,
        title: item.request.action,
        detail: item.request.detail,
        facets: { needing: 'permission' },
      })
    } else if (item.kind === 'userInput') {
      const heading = item.request.questions[0]?.prompt
      questions.push({
        key: item.id,
        itemId: item.id,
        title: heading ?? item.request.prompt,
        detail: heading === undefined || heading === item.request.prompt ? '' : item.request.prompt,
        facets: { needing: 'question' },
      })
    }
  }

  const agents = cardHomes(state)
    .filter(({ card }) => card.running)
    .map(({ card, itemId }) => ({
      // Keyed on the agent, not on its home: several cards can hang off one tool row.
      key: `agent:${card.agentId}`,
      itemId,
      title: card.title ?? card.kind ?? 'sub-agent',
      detail: card.lastTool ?? '',
      facets: subAgentFacets(card),
    }))

  /** Built from tool items so every row has an item to scroll to. */
  const workflows: PanelEntry[] = []
  for (const item of state.items) {
    if (item.kind !== 'tool') continue
    const run = item.workflow
    if (!run || !run.running) continue
    workflows.push({
      key: `workflow:${run.taskId}`,
      itemId: item.id,
      title: run.name ?? 'workflow',
      // The run's purpose, not its live status, so the row does not change on every update.
      detail: run.description ?? '',
      facets: workflowRunFacets(run),
    })
  }

  const todo = openTodo(plan)
  const waiting = questions.length + permissions.length

  return {
    questions,
    permissions,
    agents,
    assets,
    workflows,
    todo,
    waiting,
    unrouted,
    empty: waiting === 0 && agents.length === 0 && workflows.length === 0 && todo === null,
    stillRunning: somethingRunning(state.background),
    runningNamed: state.background.running.length > 0,
    scheduled: scheduleHeld(state.schedule),
  }
}

/** A plan with no steps, or with every step done, is not an open checklist. */
function openTodo(plan: PlanItem | null): PanelTodo | null {
  if (!plan) return null
  const done = plan.steps.filter((step) => step.status === 'done').length
  if (plan.steps.length === 0 || done === plan.steps.length) return null
  return {
    itemId: plan.id,
    steps: plan.steps,
    done,
    ...(plan.note !== undefined ? { note: plan.note } : {}),
  }
}
