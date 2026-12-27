import type { ConversationWait, HeldWork } from '../../../../shared/task-contracts'
import { agentStateWords } from '../../../../shared/agent-state'

/* ---------------------------------------------------------------------------
   The three vocabularies
   --------------------------------------------------------------------------- */

/** What the agent is DOING — the illustrated avatar. */
export const DOINGS = [
  'idle',
  'working',
  'thinking',
  'tool',
  'compacting',
  'replying',
  /**
   * A faceless dashed ring: no face is claimed for a doing we do not know.
   * An absent `doing` draws the same.
   */
  'unknown',
] as const

export type Doing = (typeof DOINGS)[number]

/** What the agent IS — one value at a time, drawn as the underline beneath the plate. */
export const BEINGS = [
  'unstarted',
  'starting',
  'live',
  'silent',
  'closing',
  'ended',
  'errored',
] as const

export type Being = (typeof BEINGS)[number]

/**
 * What the agent needs from you, the top-right badge. The exhaustive Records
 * below make a new member a compile error rather than a blank badge.
 */
export const NEEDINGS = ['permission', 'question', 'plan'] as const

export type Needing = (typeof NEEDINGS)[number]

/**
 * One rail row's plate and word. Kept here so lib/ code can use it without
 * importing a composable.
 */
export interface RailSays {
  readonly detail?: string
  readonly facets: AgentFacets
  readonly word: string
  /** The conversation as the menu names it: `W1 · Bakery website`. */
  readonly title?: string
  /** The server it runs on, by its connection's name; absent on this computer. */
  readonly server?: string
  /** Open in another window; never on a conversation this window holds. */
  readonly elsewhere?: true
  /**
   * Model and effort the provider reported, else the host row's own, for the
   * agent panel's cards. Absent when neither.
   */
  readonly model?: string
  readonly effort?: string
}

export interface AgentFacets {
  doing?: Doing
  being?: Being
  needing?: Needing
  /** The link to its server is lost, so what it does isn't known: the plate rests. */
  disconnected?: boolean
  /**
   * Work this session started that still runs outside the turn. A separate facet
   * so an idle or replying plate can carry it too.
   */
  detached?: boolean
  /**
   * Jobs this session holds for later (`scheduleHeld`). Separate from `detached`:
   * a waiting job has no running process.
   */
  scheduled?: boolean
  /**
   * The host's verdict on who owes this conversation the next move (`theWaitIn`).
   * Only `waiting-on-a-person` asks a person (waitSummonsAPerson); the others are
   * not Needings. Absent adds nothing to the words.
   */
  waiting?: ConversationWait
  /**
   * Where work this conversation holds stands (`theWorkIn`). standingOf reads it
   * only for an idle plate.
   */
  work?: HeldWork
  /**
   * Who waits on an answer from this conversation, read from the host's pushed
   * state: the window holds no asker's ledger.
   */
  owes?: readonly [string, ...string[]]
}

/* ---------------------------------------------------------------------------
   Words — the accessible name, and the label a row carries beside the mark
   --------------------------------------------------------------------------- */

export const DOING_WORD: Record<Doing, string> = {
  idle: 'idle',
  working: 'working',
  thinking: 'thinking',
  tool: 'using a tool',
  compacting: 'compacting context',
  replying: 'replying',
  unknown: 'state unknown',
}

export const BEING_WORD: Record<Being, string> = {
  unstarted: 'not started',
  starting: 'starting',
  live: 'live',
  silent: 'silent',
  closing: 'closing',
  ended: 'ended',
  errored: 'errored',
}

/** The shared state words' *needs you*, so the renderer spells it as the tools do. */
export const NEEDS_YOU = agentStateWords({ is: 'needs-you' })

/** `plan` keeps its own phrase: a go-ahead does not raise the *needs you* state. */
export const NEEDING_WORD: Record<Needing, string> = {
  permission: `${NEEDS_YOU} (permission)`,
  question: `${NEEDS_YOU} (question)`,
  plan: 'waiting on you (plan approval)',
}

/**
 * Plural nouns for counting needings in a sentence; NEEDING_WORD would put
 * *needs you* into a heading. `plan` has one even though summonsAttention excludes it.
 */
export const NEEDING_NOUN: Record<Needing, string> = {
  permission: 'permissions',
  question: 'questions',
  plan: 'go-aheads',
}

/** `plan` is left out: a go-ahead blocks nothing, so it must not raise attention. */
export function summonsAttention(needing: Needing | undefined): boolean {
  return needing === 'permission' || needing === 'question'
}

/**
 * Most-blocking first: a plan go-ahead blocks nothing. The rail (recordFacets)
 * and the pane (usePaneAgentState) both rank needings here.
 */
export function needingFor(input: {
  permissions: number
  questions: number
  planNeedsGoAhead: boolean
}): Needing | undefined {
  if (input.permissions > 0) return 'permission'
  if (input.questions > 0) return 'question'
  if (input.planNeedsGoAhead) return 'plan'
  return undefined
}
