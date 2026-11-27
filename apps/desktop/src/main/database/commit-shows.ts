import type { CommittedChange, WholeChange } from '../db/committed-changes'

/** The tables whose rows name what a person is asked: a write there moves the person's queue. */
const NAMES_WHAT_A_PERSON_IS_ASKED: ReadonlySet<string> = new Set(['agent_identity'])

/**
 * What a commit tells a reader of what is shown, from the tables and generations it wrote:
 * `whole`, the ledgers it changed as a whole, less those a history trim changed — a trim removes
 * only old chatter, never a row a state, a fold or a person's queue is read from (the newest of each
 * kind is always kept), so it is not announced as a change; `seen`, that anything such a reader sees
 * moved; `personsMoved`, that what a person is asked moved with no row to say so — a whole ledger, a
 * staged removal a reader sees, or a table that names it. Which written rows move a person's queue
 * is the reader's own question.
 */
export function whatACommitShows(change: CommittedChange): {
  readonly whole: readonly (readonly [string, WholeChange])[]
  readonly seen: boolean
  readonly personsMoved: boolean
} {
  const whole = [...change.whole].filter(([, why]) => why !== 'trimmed')
  return {
    whole,
    seen:
      change.rows.length > 0 ||
      whole.length > 0 ||
      change.kept.length > 0 ||
      change.visibleTables.size > 0,
    personsMoved:
      whole.length > 0 ||
      change.stagedRemovedSeen.size > 0 ||
      [...change.visibleTables].some((table) => NAMES_WHAT_A_PERSON_IS_ASKED.has(table)),
  }
}
