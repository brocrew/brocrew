import { recordsAFinishedPlan } from './held-provider-names'
import { controlHoldsTheStart, type SessionRecord } from './session-record'
import type { TranscriptItem } from './transcript'

/**
 * Plan-mode copy. A planning agent can still run tools, so this copy never calls plan mode a
 * safety gate.
 */

/**
 * Says what changes (it stops proposing and starts doing), not "approve", which would imply
 * plan mode had been blocking actions. GO_AHEAD_MESSAGE is sent on the person's behalf, so
 * GO_AHEAD_NOTE states it first and GO_AHEAD_SENDER credits the app afterwards.
 */
export const GO_AHEAD_LABEL = 'Start work on this plan'

/**
 * Where a plan is recorded. setPlanMode(false) takes effect on the next turn and sends nothing, so
 * this message starts that turn and reads to the model as the go-ahead. The renderer passes it to
 * the host so the note, the sent text and the transcript use one string. Claude's
 * planNeedsGoAhead is false and its setPlanMode rejects false.
 */
export const GO_AHEAD_MESSAGE = 'Go ahead with this plan.'

/** What the bar says above the composer while a plan is waiting for the go-ahead. */
export const GO_AHEAD_NOTE = `Planning. Starting work sends “${GO_AHEAD_MESSAGE}”`

/** What the bar says while no plan has come yet: there is nothing to start work on. */
export const PLANNING_NOTE = 'Planning.'

/** The words of the bar's button: what it says, what it sends, and the note that states it first. */
export interface StartWords {
  readonly label: string
  readonly message: string
  readonly note: string
}

/** Where the provider records no finished plan, nothing here speaks of one. */
const NO_PLAN_KNOWN = 'Go ahead.'

const START_WORDS: Readonly<Record<'a-plan' | 'an-answer', StartWords>> = {
  'a-plan': { label: GO_AHEAD_LABEL, message: GO_AHEAD_MESSAGE, note: GO_AHEAD_NOTE },
  'an-answer': {
    label: 'Start work',
    message: NO_PLAN_KNOWN,
    note: `Planning. Starting work sends “${NO_PLAN_KNOWN}”`,
  },
}

/**
 * What a planning conversation can start work on: its plan or, where the provider records no
 * finished plan, its answer. Where this window holds too little of the conversation to know, it
 * stays on offer.
 */
function startsOn(record: SessionRecord): 'a-plan' | 'an-answer' | null {
  const { meta, control } = record
  if (!meta?.planNeedsGoAhead) return null
  const unread = !controlHoldsTheStart(record)
  const records = recordsAFinishedPlan(meta.provider)
  if (records === false) return (control.answerCame ?? unread) ? 'an-answer' : null
  return records === undefined || (control.planCame ?? unread) ? 'a-plan' : null
}

/** The button's words, or null while there is nothing to start work on. */
export function startWordsFor(record: SessionRecord): StartWords | null {
  const on = startsOn(record)
  return on && START_WORDS[on]
}

/** Whether there is a plan to give the go-ahead for. */
export function planAwaitsAGoAhead(record: SessionRecord): boolean {
  return startsOn(record) === 'a-plan'
}

/** Not "You": the person did not type these words. */
export const GO_AHEAD_SENDER = 'This app'

/**
 * Shown under the sent go-ahead. The switch alone starts no turn, so this must not read as
 * optional.
 */
export const GO_AHEAD_AUTHORSHIP = 'Sent when you started work.'

/**
 * Shown on a held go-ahead while it waits; it must not say "sent", which GO_AHEAD_AUTHORSHIP
 * says once it has gone.
 */
export const GO_AHEAD_HELD_WHY = 'Sends when this turn ends.'

export const TAKE_BACK_THE_GO_AHEAD = 'Take back the go-ahead'

/**
 * Ids of taken-back go-aheads whose row may still show TYPE_TO_CARRY_ON: only when a message
 * can be sent now and no later item shows the person carried on. A later go-ahead counts even
 * if also taken back; a cancelled message does not.
 */
export function takenBackGoAheadsThatMayCarryOn(
  items: readonly TranscriptItem[],
  canTakeAMessage: boolean,
): ReadonlySet<string> {
  const open = new Set<string>()
  if (!canTakeAMessage) return open
  let carriedOnLater = false
  for (let at = items.length - 1; at >= 0; at--) {
    const item = items[at]!
    const takenBack =
      item.kind === 'queued' && item.goAhead === true && item.outcome === 'cancelled'
    if (takenBack && !carriedOnLater) open.add(item.id)
    if (thePersonCarriedOn(item)) carriedOnLater = true
  }
  return open
}

function thePersonCarriedOn(item: TranscriptItem): boolean {
  if (item.kind === 'user' || item.kind === 'continuation') return true
  return (
    item.kind === 'queued' &&
    item.relayed !== true &&
    item.report === undefined &&
    item.appNotice === undefined &&
    (item.outcome === null || item.goAhead === true)
  )
}

/**
 * Same endPlanMode transition as the go-ahead but sends no message, so leaving a plan does
 * not tell the agent to carry it out.
 */
export const LEAVE_PLAN_LABEL = 'Leave planning'

/** Said on the control, because "leave" alone does not say what happens to the plan or the turn. */
export const LEAVE_PLAN_TITLE = 'Stop planning without approving. Nothing is sent.'

/**
 * Plan chip title while planning: planning ends through the provider's own plan request, and
 * the chip offers no exit of its own.
 */
export const LEAVE_PLAN_UNAVAILABLE = "End planning through the provider's plan request."
