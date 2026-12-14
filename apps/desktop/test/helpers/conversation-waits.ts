import {
  TASK_STATES,
  type ConversationWait,
  type TaskWait,
} from '../../src/shared/work-report-contracts'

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
