import type { AgentFacets } from './agent-state'
import { pathTail } from '../../../shared/path-tail'
import { isAwaitingAnswer, type PlanItem, type TranscriptState } from './transcript'

/** Project the open panel from the transcript so both views settle a card from the same event. */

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

export interface SessionPanel {
  questions: PanelEntry[]
  permissions: PanelEntry[]
  assets: PanelAsset[]
  todo: string | null
  /**
   * Only open permissions and questions count: running agents, workflows and
   * checklists are busy, not blocked on you.
   */
  waiting: number
  /** Waiting cards this app never routed. */
  unrouted: number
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
        title: item.request.toolSaid ?? item.request.action,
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

  const waiting = questions.length + permissions.length

  return {
    questions,
    permissions,
    assets,
    todo: openTodo(plan),
    waiting,
    unrouted,
  }
}

/** A plan with no steps, or with every step done, is not an open checklist. */
function openTodo(plan: PlanItem | null): string | null {
  return plan?.steps.some((step) => step.status !== 'done') ? plan.id : null
}
