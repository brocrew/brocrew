import type { CollabAgentToolCallStatus } from '../protocol/v2/CollabAgentToolCallStatus'
import type { CommandExecutionStatus } from '../protocol/v2/CommandExecutionStatus'
import type { DynamicToolCallStatus } from '../protocol/v2/DynamicToolCallStatus'
import type { McpToolCallStatus } from '../protocol/v2/McpToolCallStatus'
import type { PatchApplyStatus } from '../protocol/v2/PatchApplyStatus'
import type { WebSearchItem } from '../protocol/WebSearchItem'

/**
 * Every status any tool item can report, the union of the generated per-type status unions. A new
 * member in any of them makes {@link toolStatusOutcome}'s switch non-exhaustive.
 */
type ToolStatus =
  | CommandExecutionStatus
  | PatchApplyStatus
  | McpToolCallStatus
  | DynamicToolCallStatus
  | CollabAgentToolCallStatus

/** The `ok` a tool result reports, plus the reason when it is not an affirmative success. */
interface ToolOutcome {
  ok: boolean
  /** Appended to the summary so a fail-closed result says why. */
  note?: string
}

/**
 * Compile-time exhaustiveness over {@link ToolStatus}. At runtime it is reached only by a value outside
 * the generated union, which must never be read as a success.
 */
function assertToolStatusExhaustive(status: never): ToolOutcome {
  return { ok: false, note: `unrecognized status ${JSON.stringify(status)}` }
}

/**
 * Map a tool item's status to its outcome, affirmative-only: only `completed` succeeds, and
 * `inProgress`, a missing status or a future status fail closed with a reason.
 */
function toolStatusOutcome(status: ToolStatus): ToolOutcome {
  switch (status) {
    case 'completed':
      return { ok: true }
    case 'failed':
      return { ok: false, note: 'failed' }
    case 'declined':
      return { ok: false, note: 'declined' }
    case 'interrupted':
      return { ok: false, note: 'interrupted' }
    case 'inProgress':
      return {
        ok: false,
        note: 'still inProgress on item/completed — the tool did not report success',
      }
    default:
      return assertToolStatusExhaustive(status)
  }
}

/**
 * Web search has no status field, so `item/completed` is its affirmative completion. A protocol status
 * field would fail this assignment to compile.
 */
const WEB_SEARCH_HAS_NO_STATUS: 'status' extends keyof WebSearchItem ? never : true = true

/**
 * The outcome for one completed tool item, affirmative-only per kind. A missing or non-string status
 * fails closed as a `tool_result` with the reason (so the card still resolves) rather than an
 * `unknown`. A `dynamicToolCall.success === false` or an `mcpToolCall.error` beside `completed` is a
 * contradiction and also fails.
 */
export function toolOutcome(type: string, item: Record<string, unknown>): ToolOutcome {
  if (type === 'webSearch') {
    void WEB_SEARCH_HAS_NO_STATUS
    return { ok: true }
  }
  const status = item['status']
  if (typeof status !== 'string') {
    return { ok: false, note: 'no status reported — cannot be read as success' }
  }
  const outcome = toolStatusOutcome(status as ToolStatus)
  if (!outcome.ok) return outcome
  // A contradiction is anything that is not an affirmative success, including `success: 'false'` and a
  // string `error`.
  if (type === 'dynamicToolCall' && isNonAffirmativeSuccess(item['success'])) {
    return { ok: false, note: `completed but reported success:${JSON.stringify(item['success'])}` }
  }
  if (type === 'mcpToolCall' && hasReportedError(item['error'])) {
    return { ok: false, note: 'completed but carried an error' }
  }
  return outcome
}

/**
 * Whether a `success` field contradicts the completed status. The shape is `boolean | null`, where
 * null or absent means not reported and the status decides; anything else present and not literally
 * `true` (`false`, `'true'`, `0`, `{}`) is a contradiction.
 */
function isNonAffirmativeSuccess(success: unknown): boolean {
  if (success === undefined || success === null) return false
  return success !== true
}

/**
 * Whether an `error` field reports an error. The shape is `McpToolCallError | null`, but a
 * non-conformant server may send a bare string, so any present non-empty value counts.
 */
function hasReportedError(error: unknown): boolean {
  if (error === undefined || error === null) return false
  if (typeof error === 'string') return error.length > 0
  return true
}
