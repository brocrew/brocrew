import { TASK_OUTCOMES } from '../../../shared/task-contracts'
import type { TaskOutcome, WorkReport } from '../../../shared/task-contracts'
import { WORK_STATE_WORD } from '../../../shared/work-state-words'
import { A_PERSON_MUST_ACT } from '../../../shared/work-report-contracts'
import { WAITING_STANDS_FOR } from '../../../shared/task-wait-vocabulary'
import { UNDRIVEN_SENTENCES, undrivenSentence } from '../../../shared/stalled-work'

/** Every value is read off WorkReport fields, never parsed out of the report's prose. */

export { WORK_STATE_WORD } from '../../../shared/work-state-words'

/**
 * An absent flag on a report that is not `answered` means no agent has said,
 * not that nothing is needed.
 */
export type PersonsPart = 'must-act' | 'asked-nothing' | 'nobody-has-said'

/** A Pick so WorkGivenOut rows can be worded by the same functions as a pushed WorkReport. */
export type WorkWords = Pick<
  WorkReport,
  'label' | 'state' | 'outcome' | 'needsUserAction' | 'stalledBecause'
> & { readonly definitionOfDone?: string | null }

export function personsPart(report: Pick<WorkWords, 'state' | 'needsUserAction'>): PersonsPart {
  // Requires `answered`: only a reply sets the flag.
  if (report.needsUserAction === true && report.state === 'answered') return 'must-act'
  return report.state === 'answered' ? 'asked-nothing' : 'nobody-has-said'
}

export function personsMark(report: Pick<WorkWords, 'state' | 'needsUserAction'>): string | null {
  return personsPart(report) === 'must-act' ? A_PERSON_MUST_ACT : null
}

/** Shared by QueuedMessage's held row and WorkReportEntry so both spell it the same. */
export const WORK_REPORT_MARK = 'This app · work you gave out'

export interface WorkReading {
  readonly definitionOfDone?: string | null
  readonly heading: string
  /**
   * The stall cause's sentence when there is a known one, else the state word.
   * WorkFacts shows it when there is no outcome.
   */
  readonly word: string
  /** `null` when no reply has landed or the outcome is not one this app knows. */
  readonly outcome: TaskOutcome | null
  readonly mark: string | null
  /** The WAITING_STANDS_FOR sentence for the state; present only when that table has it. */
  readonly why?: string
}

export function workReading(report: WorkWords): WorkReading {
  return {
    heading: report.label,
    ...(report.definitionOfDone === undefined ? {} : { definitionOfDone: report.definitionOfDone }),
    word: undrivenReason(report.stalledBecause) ?? stateWord(report.state),
    outcome: knownOutcome(report.outcome),
    mark: personsMark(report),
    ...(Object.hasOwn(WAITING_STANDS_FOR, report.state)
      ? { why: WAITING_STANDS_FOR[report.state as keyof typeof WAITING_STANDS_FOR] }
      : {}),
  }
}

/**
 * Object.hasOwn: a stored state is any short string, and a prototype key such as `constructor`
 * would index to a function.
 */
function stateWord(state: WorkReport['state']): string {
  return Object.hasOwn(WORK_STATE_WORD, state)
    ? WORK_STATE_WORD[state]
    : 'in a state this app has not been taught'
}

/** A stored outcome outside TASK_OUTCOMES reads as no outcome. */
function knownOutcome(outcome: WorkReport['outcome']): TaskOutcome | null {
  return outcome !== undefined && (TASK_OUTCOMES as readonly string[]).includes(outcome)
    ? outcome
    : null
}

/**
 * undrivenSentence throws on a cause UNDRIVEN_SENTENCES lacks, and this input can be an
 * imported or older cause such as `conversation_ended`. Object.hasOwn, not `in`, so
 * prototype keys are refused.
 */
function undrivenReason(cause: WorkReport['stalledBecause']): string | null {
  if (cause === undefined) return null
  return Object.hasOwn(UNDRIVEN_SENTENCES, cause) ? undrivenSentence(cause) : null
}

/** WorkReportEntry opens such a report rather than folding it. */
export function needsThePerson(report: Pick<WorkWords, 'state' | 'needsUserAction'>): boolean {
  return (
    personsPart(report) === 'must-act' ||
    report.state === 'waiting-on-a-person' ||
    report.state === 'waiting-on-an-answer'
  )
}

/** The outcome and required action remain visible while a report is folded. */
export function workSummary(reading: WorkReading): string {
  return [reading.outcome ?? reading.word, reading.mark].filter(Boolean).join(' · ')
}
