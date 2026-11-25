import type { LedgerWalk, QuestionEndedWithItsPieceEvent, RequestState } from './question-contracts'

export const ENDED_UNANSWERED = [
  'withdrawn',
  'work-withdrawn',
  'work-closed',
  'work-replied',
] as const satisfies readonly ('withdrawn' | QuestionEndedWithItsPieceEvent['ending'])[]

/** How a question or to-do can end with nobody having answered it. */
export type EndedUnanswered = (typeof ENDED_UNANSWERED)[number]

/** A request's state as one of those endings, or `null` for any other state. */
export function endedUnanswered(state: RequestState): EndedUnanswered | null {
  return ENDED_UNANSWERED.find((one) => one === state) ?? null
}

/** The store's walk of the questions waiting on the person, with each one ended unanswered. */
export type PersonsQuestionsWalk<Row> = LedgerWalk<Row> & {
  readonly endings?: readonly {
    readonly requestId: string
    readonly ending: EndedUnanswered
    readonly at: number
  }[]
}

/**
 * What a window reads: `ended` names the questions that ended unanswered since the app started, so
 * it can keep the card of one the person was typing on.
 */
export type PersonsQuestionsRead<Row> = LedgerWalk<Row> & {
  readonly ended?: readonly { readonly requestId: string; readonly ending: EndedUnanswered }[]
}

/** Why a person's answer to a question this app asked was not sent, by how the question ended. */
export const A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION: Readonly<
  Record<Exclude<RequestState, 'open'>, string>
> = {
  answered: 'That question was already answered, so your answer was not sent.',
  rejected: 'That question was already declined, so your answer was not sent.',
  decided: 'That question was already settled, so your answer was not sent.',
  withdrawn: 'The conversation that asked took that question back, so your answer was not sent.',
  abandoned: 'That question was given up before this answer came, so your answer was not sent.',
  stranded: 'That question was left behind when this app stopped, so your answer was not sent.',
  interrupted: 'The turn that asked it was stopped, so your answer was not sent.',
  'work-withdrawn': 'The work that question was about was taken back, so your answer was not sent.',
  'work-closed': 'The work that question was about was closed, so your answer was not sent.',
  'work-replied': 'The work that question was about was handed back, so your answer was not sent.',
  'recipient-ended':
    'That question was closed when the one it was asked of was ended, so your answer was not sent.',
  'forwarding-retired':
    'That question was passed up, and forwarding was retired, so your answer was not sent.',
}
