import type { LedgerWalk } from './question-contracts'

/** The store's walk of the questions waiting on the person, with each one taken back and when. */
export type PersonsQuestionsWalk<Row> = LedgerWalk<Row> & {
  readonly withdrawals?: readonly { readonly requestId: string; readonly at: number }[]
}

/**
 * What a window reads: `withdrawn` names the questions taken back since the app started, so it can
 * keep the card of one the person was answering.
 */
export type PersonsQuestionsRead<Row> = LedgerWalk<Row> & {
  readonly withdrawn?: readonly string[]
}
