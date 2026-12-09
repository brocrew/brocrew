import type { CommittedChange, WholeChange } from './committed-changes'

const NAMES_WHAT_A_PERSON_IS_ASKED: ReadonlySet<string> = new Set(['agent_identity'])

/**
 * `personsMoved`: a whole change, a staged removal a reader sees, or a write to a table
 * above; the caller checks rows.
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
