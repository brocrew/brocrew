import type { FileChange } from '@brobot2/runtime'
import type { TranscriptItem, TranscriptState } from './transcript'

/**
 * Folds a conversation's file changes to one row per file. Rows hold no diff text; diffBody reads
 * it.
 */

export interface ChangeRow {
  readonly path: string
  readonly status: FileChange['status']
  readonly oldPath?: string
  readonly added?: number
  readonly removed?: number
  /** True when THIS file's diff was over the per-file ceiling — the row stubs to "open in editor". */
  readonly oversize?: boolean
  /** True when the diff would have fit but the report's budget was spent by the files ahead of it. */
  readonly crowdedOut?: boolean
  /** The report holding this file's diff, or null when none holds one. */
  readonly bodyReportId: string | null
  /** The provider signal this row came from — `turn/diff/updated`, `Edit`, `Write`. */
  readonly source: string
  /** The turn this file was last touched in, counting from 1. Drives the This turn / Whole scope. */
  readonly turn: number
}

export interface ChangeSet {
  /** One row per distinct path, in the order the files were first seen. */
  readonly rows: ChangeRow[]
  /** The turn number the conversation is on — `rows.filter(r => r.turn === turn)` is "this turn". */
  readonly turn: number
  /** Allowed file permissions that did not say which files. A count, not rows: there is no path. */
  readonly underDisclosed: number
  /** Files past the per-event file cap, summed over the held reports. */
  readonly dropped: number
  /**
   * Reports a window release dropped past MAX_CARRIED_CHANGE_REPORTS. Counts reports, not files.
   */
  readonly droppedReports: number
  readonly sources: string[]
}

/**
 * Later wins per path: Codex re-sends the turn's snapshot, Claude one edit at a time.
 * Absent counts mean not counted (Claude); zero means a diff that nets to nothing.
 */
export function changeSet(state: TranscriptState): ChangeSet {
  const byPath = new Map<string, ChangeRow>()
  const sources: string[] = []
  let underDisclosed = 0
  let dropped = 0

  for (const item of state.items)
    if (item.kind === 'permission' && isUndisclosedFileChange(item)) underDisclosed += 1

  // Same expression the reducer stamps reports with, so This turn matches a report filed on turn 0.
  const turn = Math.max(state.changes.turn, 1)
  for (const report of state.changes.reports) {
    dropped += report.dropped
    if (!sources.includes(report.source)) sources.push(report.source)
    for (const change of report.changes) {
      const existing = byPath.get(change.path)
      byPath.set(change.path, {
        path: change.path,
        status: change.status,
        ...(change.oldPath !== undefined ? { oldPath: change.oldPath } : {}),
        ...(change.added !== undefined ? { added: change.added } : {}),
        ...(change.removed !== undefined ? { removed: change.removed } : {}),
        ...(change.oversize ? { oversize: true } : {}),
        ...(change.crowdedOut ? { crowdedOut: true } : {}),
        // A later report with no body for this path keeps the earlier report's body as the one to
        // open.
        bodyReportId: change.diff !== undefined ? report.id : (existing?.bodyReportId ?? null),
        source: report.source,
        turn: report.turn,
      })
    }
  }
  return {
    rows: [...byPath.values()],
    turn,
    underDisclosed,
    dropped,
    droppedReports: state.changes.dropped,
    sources,
  }
}

/** Counts only allowed answers: a declined or unanswered card changed nothing. */
function isUndisclosedFileChange(item: Extract<TranscriptItem, { kind: 'permission' }>): boolean {
  if (item.request.kind !== 'file') return false
  if (!item.request.scope.underDisclosed) return false
  return (
    item.outcome === 'allow' ||
    item.outcome === 'allow_for_session' ||
    item.outcome === 'allow_all_for_session' ||
    item.outcome === 'allow_always'
  )
}

export function diffBody(state: TranscriptState, row: ChangeRow): string | null {
  if (row.bodyReportId === null) return null
  const report = state.changes.reports.find((entry) => entry.id === row.bodyReportId)
  return report?.changes.find((change) => change.path === row.path)?.diff ?? null
}

export function scoped(set: ChangeSet, scope: 'turn' | 'conversation'): ChangeRow[] {
  return scope === 'conversation' ? set.rows : set.rows.filter((row) => row.turn === set.turn)
}

export function totals(rows: readonly ChangeRow[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const row of rows) {
    added += row.added ?? 0
    removed += row.removed ?? 0
  }
  return { added, removed }
}

/** Claude rows carry no counts, so they are never net unchanged. */
export function isNetUnchanged(row: ChangeRow): boolean {
  return row.added === 0 && row.removed === 0
}

/** Counts the whole conversation, not the pane's scope; null when there are no rows. */
export function tabCount(set: ChangeSet): number | null {
  return set.rows.length > 0 ? set.rows.length : null
}
