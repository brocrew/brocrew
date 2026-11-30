import type { KeptChatterTable, RepeatingWarning } from '../kept-chatter-shape'
import { isPlainRecord } from '@brobot2/runtime/wire-values'

/** The "command completed" marker that was decided on; every other state stays. */
const commandCompleted = (raw: unknown): boolean =>
  isPlainRecord(raw) && raw['type'] === 'command_lifecycle' && raw['state'] === 'completed'

/** A compaction that finished; any other residual system status stays. */
const compactionFinished = (raw: unknown): boolean =>
  isPlainRecord(raw) &&
  raw['type'] === 'system' &&
  raw['subtype'] === 'status' &&
  raw['compact_result'] === 'success' &&
  (raw['status'] ?? null) === null

export const CLAUDE_KEPT_CHATTER: KeptChatterTable = {
  command_lifecycle: { category: 'lifecycle', newest: 0, routine: commandCompleted },
  status: { category: 'activity', newest: 0, routine: compactionFinished },
  tool_progress: { category: 'activity', newest: 1 },
  background_tasks_changed: { category: 'lifecycle', newest: 1 },
  commands_changed: { category: 'lifecycle', newest: 1 },
}

/** The wording the runtime's Claude adapter writes for a rate-limit warning. */
export const CLAUDE_REPEATING_WARNINGS: readonly RepeatingWarning[] = [
  {
    kind: 'usage close',
    said: (message) => message.startsWith('claude is approaching its rate limit'),
  },
]

/** Raw Claude shapes that carry a message: history keeps an `unknown` row that holds any of them. */
export const CLAUDE_MESSAGE_SHAPES = {
  roles: ['user', 'assistant'],
  types: ['message'],
  phases: [],
} as const
