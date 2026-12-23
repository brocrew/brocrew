import type { TranscriptEvent } from '../../shared/conversation-events'
import type { ScheduleLevel } from '../../shared/agent-state-contracts'
import type { PieceRow } from '../../shared/task-contracts'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import { PIECE_EVENT_TYPES } from '../../shared/tasks'
import { ROUTED_REQUEST_EVENT_TYPES } from '../../shared/routed-request-events'

export function earliest(moments: readonly number[]): number | null {
  return moments.length === 0 ? null : Math.min(...moments)
}

export const GRANTS_MAY_MOVE: ReadonlySet<TranscriptEvent['type']> = new Set<
  TranscriptEvent['type']
>(['work_given', 'work_replied', 'work_taken_back', 'work_closed', 'message_unqueued'])

// Text, token and tool frames do not change the canonical state inputs.
export const MOVES_A_LIVE_FACT: ReadonlySet<TranscriptEvent['type']> = new Set<
  TranscriptEvent['type']
>([
  'status',
  'background_work',
  'scheduled_work',
  'conversation_reset',
  'instruction_proposed',
  'instruction_settled',
])

export const MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE: ReadonlySet<TranscriptEvent['type']> = new Set<
  TranscriptEvent['type']
>([
  'user_turn',
  'turn',
  'message_queued',
  'message_unqueued',
  'work_replied',
  'work_status_set',
  'replaced_by',
])

// Job ordering does not change a schedule level.
export const theSameLevel = (one: ScheduleLevel, other: ScheduleLevel): boolean =>
  one.dropped === other.dropped &&
  one.jobs.length === other.jobs.length &&
  one.jobs.every((job) => {
    const beside = other.jobs.find((held) => held.id === job.id)
    return (
      beside !== undefined &&
      beside.schedule === job.schedule &&
      beside.recurring === job.recurring &&
      beside.prompt === job.prompt &&
      beside.nominalAt === job.nominalAt &&
      beside.notStarted === job.notStarted
    )
  })

export const MOVES_ITS_NAME: ReadonlySet<TranscriptEvent['type']> = new Set<
  TranscriptEvent['type']
>([...PIECE_EVENT_TYPES, 'replaced_by', 'titled'])

export const MOVES_WHAT_A_PERSON_IS_ASKED: ReadonlySet<TranscriptEvent['type']> = new Set<
  TranscriptEvent['type']
>([
  ...ROUTED_REQUEST_EVENT_TYPES,
  ...PIECE_EVENT_TYPES,
  ...MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE,
  'permission_request',
  'user_input_request',
  'instruction_proposed',
  'instruction_settled',
  'mcp_server_requested',
  'mcp_server_request_settled',
  'work_stall_told',
  'work_interrupted',
  'work_restarted',
  // A person incident listed or resolved changes what a person is asked.
  'work_reconciliation',
  'status',
  // A level's end can leave a person's own turn's piece waiting on them.
  'background_work',
  'scheduled_work',
])

/**
 * The conversations of a change that can only take something of theirs off the person's count, so
 * its read may wait; left out for any other change.
 */
export type OnlyTakesOff = readonly string[]

/**
 * A turn's start, and words queued for one, can take a piece off what waits on a person and never
 * put one on. A background or scheduled level is not among them: its end can put one on.
 */
export const onlyTakesOffWhatWaits = (row: {
  readonly rowType: TranscriptEvent['type']
  readonly state?: string
}): boolean =>
  row.rowType === 'user_turn' ||
  row.rowType === 'message_queued' ||
  (row.rowType === 'status' && row.state === 'working')

/** The reconciliation steps that list or resolve a person incident; the holder and giver steps don't. */
export const ASKS_A_PERSON_STEPS: ReadonlySet<string> = new Set(['person', 'resolved'])

export const MOVES_ITS_GIVERS_WAIT: ReadonlySet<TranscriptEvent['type']> = new Set<
  TranscriptEvent['type']
>(['work_given', 'work_replied', 'work_taken_back', 'work_closed'])

export function howItsWorkIsDrawn(composed: readonly PieceRow[]): ReadonlyMap<string, string> {
  return new Map(
    composed
      .filter((piece) => TASK_IS_OPEN[piece.state])
      .map((piece) => [piece.piece, asItIsDrawn(piece)] as const),
  )
}

function asItIsDrawn(piece: PieceRow): string {
  return piece.stalledBecause === null ? piece.state : `${piece.state} · ${piece.stalledBecause}`
}
