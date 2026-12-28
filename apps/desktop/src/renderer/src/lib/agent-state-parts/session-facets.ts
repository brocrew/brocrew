import { WAITING_FOR_YOU } from '../open-steps'
import type { ConversationWait, HeldWork } from '../../../../shared/task-contracts'
import type { LivenessState, SessionStatus } from '../../../../shared/runtime-ipc'
import type { SessionPhase } from '../session-record'
import type { RoutedAway, TranscriptState } from '../transcript'
import type { Doing, Being, Needing, AgentFacets } from './facets'

export interface SessionFacetInput {
  /**
   * `opening` is the only source of the `starting` being; `recorded` reads as
   * nothing running here (nothingDoingHere).
   */
  phase: SessionPhase | null
  status: SessionStatus | null
  activity: TranscriptState['activity']
  streaming: boolean
  liveness: LivenessState | null
  needing?: Needing
  disconnected?: boolean
  /**
   * Compute with `somethingRunning`: a level can carry rows it could not list
   * (`dropped`), so `running.length` alone undercounts.
   */
  detached?: boolean
  /** Compute with `scheduleHeld`, which also counts `dropped` jobs. */
  scheduled?: boolean
  /**
   * Use `theWaitIn` rather than reading the row: it applies the host's verdict
   * on who owes the next move.
   */
  waiting?: ConversationWait
  /** Use `theWorkIn`. */
  work?: HeldWork
  /** Compute with `parkedOnAnotherAnswer`. */
  parkedOnAnotherAnswer?: boolean
  owes?: readonly [string, ...string[]]
}

/**
 * Drawn from its ledger, or stopped by the fold's status or the provider's
 * liveness. Those two land separately, so sessionDoing and sessionBeing share this check.
 */
function nothingDoingHere(input: SessionFacetInput): boolean {
  return (
    input.phase === 'recorded' ||
    input.status === 'ended' ||
    input.status === 'errored' ||
    input.liveness === 'ended' ||
    input.liveness === 'errored'
  )
}

type ActivityPhase = NonNullable<TranscriptState['activity']>['phase']

/**
 * Shared by sessionDoing and activityLine so they agree on a phase.
 * `waiting` maps to `working`: what it waits for is the needing badge's job.
 */
const DOING_OF_PHASE = {
  thinking: 'thinking',
  tool: 'tool',
  compacting: 'compacting',
  waiting: 'working',
} as const satisfies Record<ActivityPhase, Doing>

/**
 * `status` decides busy or idle, and `activity` only says what kind of busy:
 * activity can arrive while no turn is open, so it must not promote an idle
 * session. `streaming` outranks both, because tool activity can lag behind the reply.
 */
export function sessionDoing(input: SessionFacetInput): Doing {
  if (nothingDoingHere(input)) return 'idle'
  if (input.streaming) return 'replying'
  if (input.status === 'waiting_permission' && input.parkedOnAnotherAnswer === true) return 'idle'
  // Busy by the host's status; only here may `activity` refine it.
  if (input.status === 'working' || input.status === 'waiting_permission') {
    const refined = input.activity ? DOING_OF_PHASE[input.activity.phase] : undefined
    return refined ?? 'working'
  }
  if (input.status === 'idle') return 'idle'
  // No status from the host, so no claim.
  return 'unknown'
}

/**
 * Cards went to another conversation and none are left for a person
 * (`yours` is the count after forAPerson).
 */
export function parkedOnAnotherAnswer(
  yours: { readonly permissions: number; readonly questions: number },
  routedAway: RoutedAway | undefined,
): boolean {
  return routedAway !== undefined && yours.permissions === 0 && yours.questions === 0
}

/** Not DOING_WORD: a short label a tool name is appended to ("running Bash"). */
const PILL_WORD = {
  working: 'working',
  thinking: 'thinking',
  tool: 'running',
  compacting: 'compacting context',
  replying: 'replying',
} as const satisfies Record<Exclude<Doing, 'idle' | 'unknown'>, string>

/**
 * Blue is running, amber is waiting. `compacting` is amber: the conversation
 * cannot take a turn until it finishes.
 */
const PILL_TONE = {
  working: 'live',
  thinking: 'live',
  tool: 'live',
  compacting: 'waiting',
  replying: 'live',
} as const satisfies Record<Exclude<Doing, 'idle' | 'unknown'>, 'live' | 'waiting'>

export interface ActivityLine {
  doing: Exclude<Doing, 'idle' | 'unknown'>
  word: string
  detail?: string
  tone: 'live' | 'waiting'
}

/**
 * Null with no activity, or when sessionDoing says idle or unknown, so a stale
 * activity cannot keep a pill on an ended session.
 */
export function activityLine(input: SessionFacetInput): ActivityLine | null {
  const activity = input.activity
  if (!activity) return null
  const doing = sessionDoing(input)
  if (doing === 'idle' || doing === 'unknown') return null
  // What asked for a person's answer does not run until it has one.
  if (input.status === 'waiting_permission' && doing !== 'replying')
    return { doing, word: WAITING_FOR_YOU, tone: 'waiting' }
  // Drop the detail once the doing has moved past the phase that wrote it, or
  // the pill reads "replying Bash".
  const current = DOING_OF_PHASE[activity.phase] === doing
  const waiting = current && activity.phase === 'waiting'
  return {
    doing,
    // `waiting` comes from Claude's `requesting` status: the model has not begun,
    // so not "working".
    word: waiting ? 'waiting' : PILL_WORD[doing],
    ...(current && activity.detail !== undefined ? { detail: activity.detail } : {}),
    tone: waiting ? 'waiting' : PILL_TONE[doing],
  }
}

/**
 * One composition for every surface that shows the line. The space is written
 * here: Vue's whitespace condensing can drop it between template nodes.
 */
export function activityWords(line: ActivityLine | null): string {
  if (line === null) return ''
  return line.detail === undefined ? line.word : `${line.word} ${line.detail}`
}

/**
 * `closing` is this window's own fact: LivenessState has no such value and
 * stays `live` during teardown, so the close control sets `phase: 'closing'`
 * before awaiting the host. Checked after nothingDoingHere: a landed stop is newer.
 */
export function sessionBeing(input: SessionFacetInput): Being | undefined {
  if (input.phase === 'opening') return 'starting'
  if (nothingDoingHere(input)) return undefined
  // Above `silent`: a provider going quiet during teardown is expected, and
  // closing explains it.
  if (input.phase === 'closing') return 'closing'
  // `live` is not drawn: it would show whether a provider process runs in
  // this window.
  if (input.liveness === 'silent') return 'silent'
  return undefined
}

export function sessionFacets(input: SessionFacetInput): AgentFacets {
  const being = sessionBeing(input)
  return {
    doing: sessionDoing(input),
    ...(being ? { being } : {}),
    ...(input.needing ? { needing: input.needing } : {}),
    ...(input.disconnected ? { disconnected: true } : {}),
    ...(input.detached ? { detached: true } : {}),
    ...(input.scheduled ? { scheduled: true } : {}),
    ...(input.waiting ? { waiting: input.waiting } : {}),
    ...(input.work ? { work: input.work } : {}),
    ...(input.owes ? { owes: input.owes } : {}),
  }
}
