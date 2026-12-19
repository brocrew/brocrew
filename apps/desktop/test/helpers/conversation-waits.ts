import {
  TASK_IS_OPEN,
  TASK_STATES,
  type ConversationWait,
  type TaskWait,
} from '../../src/shared/work-report-contracts'
import type { PieceRow } from '../../src/shared/task-contracts'

/** ⚑ **The same waits as data**, filtered out of {@link TASK_STATES} rather than retyped. */
export const TASK_WAITS: readonly TaskWait[] = TASK_STATES.filter((state): state is TaskWait =>
  state.startsWith('waiting-on-'),
)

/** The conversation waits used by the test sweeps, derived from task states. */
export const CONVERSATION_WAITS: readonly ConversationWait[] = TASK_WAITS.filter(
  (wait): wait is ConversationWait =>
    wait !== 'waiting-on-the-person-who-asked' &&
    wait !== 'waiting-on-the-person-who-wrote' &&
    wait !== 'waiting-on-purpose',
)

/** ⚑ A row the composition can be handed, with every field spelled so nothing is inherited. */
export const rowFor = (
  state: PieceRow['state'],
  holder = 'sess_w',
  piece = 'work_1',
): PieceRow => ({
  piece,
  label: 'W1.1',
  parent: 'work_root',
  title: 'work',
  brief: 'work',
  giver: 'sess_pm',
  owner: holder,
  givenAt: 10,
  messageId: null,
  state,
  endedAt: TASK_IS_OPEN[state] ? null : 20,
  endedBy: null,
  outcome: state === 'answered' ? 'done' : null,
  stalledBecause: state === 'stalled' ? 'turn_ended' : null,
  stalledAt: state === 'stalled' ? 15 : null,
  stalledBy: null,
  questionLostAtRestart: false,
  resources: [],
  summary: null,
  answerReachedNobody: false,
  needsUserAction: false,
  statusLine: null,
})
