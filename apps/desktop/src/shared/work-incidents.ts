import type { TaskStallCause } from './task-contracts'

/**
 * What can be wrong with an open piece that no other list shows a person:
 *  - `wait-needs-classification` — it is marked as waiting on purpose but names nothing that will
 *    end the wait: a mark from before a wait named its target;
 *  - `stopped` — work a person gave that a drive left open: nothing drives it and it waits on
 *    nothing, with the cause seen;
 *  - `wait-target-ended` — the piece or question it waits on has ended;
 *  - `wait-target-missing` — the question, job or background task it waits on is gone or unreadable;
 *  - `wait-circular` — it waits on another piece that waits back on it, so neither moves;
 *  - `notice-not-delivered` — a reminder or notice about it could not be delivered;
 *  - `recovery-pending`, `recovery-declined`, `recovery-failed` — the app's continuing of a turn
 *    it cut is waiting, was declined, or failed.
 */
export const WORK_INCIDENT_KINDS = [
  'wait-needs-classification',
  'stopped',
  'wait-target-ended',
  'wait-target-missing',
  'wait-circular',
  'notice-not-delivered',
  'recovery-pending',
  'recovery-declined',
  'recovery-failed',
] as const
export type WorkIncidentKind = (typeof WORK_INCIDENT_KINDS)[number]

/** One open piece and what is wrong with it, as *Waiting on you* draws it. */
export interface WorkIncident {
  /** The piece, by id. */
  readonly piece: string
  /** The label a person says out loud, such as `W6.4.1`. */
  readonly label: string
  /** Its title, as it stands now. */
  readonly title: string | null
  /** The conversation holding it, by id. */
  readonly holder: string
  /** What to call that conversation: its agent's name. */
  readonly holderName: string
  /** The conversation that gave it, by id; `null` for work a person gave. */
  readonly giver: string | null
  /** What to call the giver: its agent's name; `null` for work a person gave. */
  readonly giverName: string | null
  readonly recovery?: {
    readonly because: 'usage-limit' | 'sign-in' | 'program' | 'app-restart'
    readonly resumesAt: number | null
  }
  readonly kind: WorkIncidentKind
  /** Since when, epoch ms: the row that put the piece in this state. */
  readonly since: number
  /** What stopped driving it, where that is known. */
  readonly cause?: TaskStallCause
  /** For `wait-circular`: the label of the piece it waits on that waits back on it. */
  readonly other?: string
  /** When its holder and its giver were told of it, epoch ms; absent until each is. */
  readonly told?: { readonly holder?: number; readonly giver?: number }
}

/**
 * Whether a person can do anything about an incident, and so whether *Waiting on you* lists it. A
 * stall an agent owns, in a mark that names nothing, an ended wait or a circle, in a piece another
 * conversation gave, or in a recovery that only has to wait, goes to its holder and its giver and
 * stays with them. What a person is left with is work they gave that stopped, a notice that
 * reached nobody, and the app's own recovery that failed. (A stop a person asked for is theirs
 * whatever the kind; the host decides that.)
 */
export function aPersonCanActOn(one: Pick<WorkIncident, 'kind' | 'giver'>): boolean {
  switch (one.kind) {
    case 'wait-needs-classification':
    case 'wait-target-ended':
    case 'wait-target-missing':
    case 'wait-circular':
    case 'recovery-pending':
      return false
    case 'stopped':
      return one.giver === null
    case 'notice-not-delivered':
    case 'recovery-declined':
    case 'recovery-failed':
      return true
  }
}

/**
 * A turn a sign-in cut is listed once, however much work it was on: on work another conversation
 * gave, where there is any, since only that can be taken back.
 */
export function onceForEachSignInCut(rows: readonly WorkIncident[]): WorkIncident[] {
  const listed = new Map<string, WorkIncident>()
  for (const one of rows) {
    if (one.recovery?.because !== 'sign-in') continue
    const before = listed.get(one.holder)
    if (before === undefined || (before.giver === null && one.giver !== null))
      listed.set(one.holder, one)
  }
  return rows.filter((one) => one.recovery?.because !== 'sign-in' || listed.get(one.holder) === one)
}
