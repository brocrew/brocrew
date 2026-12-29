import { nativeRun, commandInput, agentInput, runLine, checklistRun } from '../native-run'
import {
  ASKED_QUESTION_LIMITS,
  wrapUnknown,
  type PlanStep,
  type RuntimeEvent,
  type UnknownCategory,
} from '../events'
import { parseUnifiedDiff } from '../file-change'
import { boundRecall, type MemoryRecallEntry } from '../memory-recall'
import { isCodexUnauthorized } from './auth-probe'
import { isRecord, readField, readNumber, readString, truncate } from '../wire-values'
import type { ThreadItem } from './protocol/v2/ThreadItem'
import type { TurnPlanStepStatus } from './protocol/v2/TurnPlanStepStatus'
import { rateLimitPressure, rateLimitUsage, type RateLimitWatch } from './rate-limits'
import {
  isWarningMethod,
  warningMessage,
  rerouteMessage,
  safetyBufferingMessage,
  notificationCategory,
  codexUnanswered,
  unrecognized,
} from './normalize-parts/notification-methods'
import {
  UNSUMMARISED_TOOL_KIND,
  argumentsSummary,
  resultSummary,
} from './normalize-parts/tool-results'
import { subAgentBirth, collabSummary } from './normalize-parts/sub-agent-items'
import { toolOutcome } from './normalize-parts/tool-status'
import { turnErrorText } from './normalize-parts/turn-outcome'

export { RateLimitWatch, rateLimitUsage, type UsageBucket } from './rate-limits'
export {
  codexTurnHitItsUsageLimit,
  codexErrorIsAUsageLimit,
  codexRefusal,
  codexTurnFailedOnItsCredential,
  codexTurnOutcome,
  turnErrorText,
} from './normalize-parts/turn-outcome'
export {
  UNSUMMARISED_TOOL_KIND,
  codexToolAnswerParts,
  readCodexSkill,
} from './normalize-parts/tool-results'
export { subAgentBirth } from './normalize-parts/sub-agent-items'

/**
 * Turn lifecycle (session, turn end) is left to the handle and SessionMachine.
 * Pure except `watch`: rate-limit frames are sparse, so judging one needs the
 * earlier frames.
 */
export function normalizeNotification(
  method: string,
  params: unknown,
  watch?: RateLimitWatch,
): RuntimeEvent[] {
  switch (method) {
    case 'item/agentMessage/delta': {
      const raw = readField(params, 'delta')
      if (typeof raw !== 'string') return [unrecognized(method, params)]
      return raw ? [{ type: 'assistant_delta', text: raw }] : []
    }

    case 'item/started':
      return itemToEvents(readField(params, 'item'), 'started')

    case 'item/completed':
      return itemToEvents(readField(params, 'item'), 'completed', readString(params, 'turnId'))

    case 'item/reasoning/summaryTextDelta': {
      const delta = readField(params, 'delta')
      if (typeof delta !== 'string') return [unrecognized(method, params)]
      return delta ? [{ type: 'thinking', phase: 'delta', text: delta }] : []
    }

    // A delta with no text marks the boundary between summary parts.
    case 'item/reasoning/summaryPartAdded':
      return [{ type: 'thinking', phase: 'delta' }]

    // Codex restates the whole plan each time, so no state is kept. `item/plan/delta`
    // stays chatter: concatenated deltas need not match the final plan.
    case 'turn/plan/updated': {
      const plan = readField(params, 'plan')
      if (!Array.isArray(plan)) return [unrecognized(method, params)]
      const steps: PlanStep[] = []
      for (const entry of plan) {
        const text = readString(entry, 'step')
        const status = planStepStatus(readString(entry, 'status') as TurnPlanStepStatus)
        // One unreadable entry rejects the whole notification rather than render a plan with a hole.
        if (!text || !status) return [unrecognized(method, params)]
        steps.push({ text, status })
      }
      const explanation = readString(params, 'explanation')
      return [
        {
          type: 'plan_update',
          steps,
          run: checklistRun(steps, explanation),
          ...(explanation ? { note: explanation } : {}),
        },
      ]
    }

    // `last`, not `total`: `total` is cumulative billing and can exceed the window;
    // `last` is what fills it now.
    case 'thread/tokenUsage/updated': {
      const usage = readField(readField(params, 'tokenUsage'), 'last')
      const used = readNumber(usage, 'totalTokens')
      if (used === undefined) return [unrecognized(method, params)]
      const window = readNumber(readField(params, 'tokenUsage'), 'modelContextWindow')
      return [
        {
          type: 'context_reading',
          reading:
            window !== undefined && window > 0
              ? { kind: 'proportional', used, window, windowSource: 'reported' }
              : { kind: 'tokens', used },
          source: method,
        },
      ]
    }

    // Deprecated in favour of the `contextCompaction` item, but older app-servers
    // still send it.
    case 'thread/compacted':
      return [{ type: 'compaction', source: method }]

    // Each payload is a full snapshot of the turn's diff, so the consumer folds by path.
    case 'turn/diff/updated': {
      const diff = readString(params, 'diff')
      if (!diff) return [unrecognized(method, params)]
      const parsed = parseUnifiedDiff(diff)
      // No change parsed: keep the payload loud rather than report zero changes.
      if (parsed.changes.length === 0) return [unrecognized(method, params)]
      return [
        {
          type: 'file_change',
          changes: parsed.changes,
          ...(parsed.dropped > 0 ? { dropped: parsed.dropped } : {}),
          source: method,
        },
      ]
    }

    case 'error': {
      // Current `ErrorNotification` carries `error.message`; fall back to a legacy top-level `message`.
      const turnError = readField(params, 'error')
      const message = turnErrorText(turnError, readString(params, 'message') || 'codex error')
      return [
        {
          type: 'error',
          message,
          fatal: false,
          ...(isCodexUnauthorized(turnError) ? { cause: 'auth' as const } : {}),
          ...codexUnanswered(params, message),
        },
      ]
    }

    // Routine rate-limit frames stay chatter; a throttle the user feels is surfaced.
    case 'account/rateLimits/updated': {
      const snapshot = readField(params, 'rateLimits')
      const pressure = watch ? watch.observe(snapshot) : rateLimitPressure(snapshot)
      // Read from the merged reading, so a sparse frame does not look like a window
      // that lost its reset.
      const usage = rateLimitUsage(watch ? watch.lastReading() : { snapshot, mainLimitId: null })
      const said: RuntimeEvent[] = pressure
        ? [pressure]
        : [wrapUnknown('codex', { method, params }, 'lifecycle', method)]
      return usage === null ? said : [...said, usage]
    }

    // `showBufferingUi` is the provider's own gate: `false` stays lifecycle chatter.
    case 'model/safetyBuffering/updated': {
      if (readField(params, 'showBufferingUi') !== true) {
        return [wrapUnknown('codex', { method, params }, 'lifecycle', method)]
      }
      return [{ type: 'error', message: safetyBufferingMessage(params), fatal: false }]
    }

    // Always surfaced: the only ModelRerouteReason is `highRiskCyberActivity`.
    case 'model/rerouted':
      return [{ type: 'error', message: rerouteMessage(params), fatal: false }]

    case 'turn/started':
    case 'turn/completed':
    case 'thread/started':
    case 'thread/closed':
      return []

    default:
      if (isWarningMethod(method)) {
        return [{ type: 'error', message: warningMessage(method, params), fatal: false }]
      }
      // Wrapped raw payload, classified by method so recognized streams stay quiet.
      return [wrapUnknown('codex', { method, params }, notificationCategory(method), method)]
  }
}

function planStepStatus(status: TurnPlanStepStatus): PlanStep['status'] | null {
  switch (status) {
    case 'pending':
      return 'pending'
    case 'inProgress':
      return 'active'
    case 'completed':
      return 'done'
    default:
      return assertPlanStatusExhaustive(status)
  }
}

/** Compile-time exhaustiveness over `TurnPlanStepStatus`; a runtime-novel value is unreadable. */
function assertPlanStatusExhaustive(status: never): null {
  void status
  return null
}

/** A Map so a `type` such as `toString` cannot read an inherited member. */
const TOOL_ITEM_NAMES = new Map<string, string>([
  ['commandExecution', 'shell'],
  ['fileChange', 'apply_patch'],
  ['mcpToolCall', 'mcp'],
  ['webSearch', 'web_search'],
  ['dynamicToolCall', 'tool'],
  ['collabAgentToolCall', 'collab'],
])

/**
 * An MCP item missing its server or tool gets the generic label, never half a
 * qualified name.
 */
function toolItemName(type: string, item: Record<string, unknown>): string {
  if (type === 'dynamicToolCall') {
    const tool = readString(item, 'tool')
    if (tool) {
      const namespace = readString(item, 'namespace')
      return truncate(namespace ? `${namespace}__${tool}` : tool)
    }
  }
  if (type === 'mcpToolCall') {
    const server = readString(item, 'server')
    const tool = readString(item, 'tool')
    // Bounded: the names come from third-party MCP servers.
    if (server && tool) return truncate(`mcp__${server}__${tool}`)
  }
  return TOOL_ITEM_NAMES.get(type) ?? 'tool'
}

/** Exported so callers counting tool calls (sub-agents.ts) share itemCategory's list. */
export function isCodexToolItem(type: string): boolean {
  return itemCategory(type as ThreadItem['type']) === 'tool'
}

/** Compile-time exhaustiveness: a new `ThreadItem['type']` fails the build until classified. */
function assertItemExhaustive(type: never): UnknownCategory {
  void type // reachable at runtime only for an unrecognized `type` string → genuinely unknown
  return 'unrecognized'
}

function itemCategory(
  type: ThreadItem['type'],
): 'message' | 'tool' | 'subAgent' | 'image' | 'compaction' | UnknownCategory {
  switch (type) {
    case 'agentMessage':
      return 'message'
    case 'subAgentActivity':
      return 'subAgent'
    case 'commandExecution':
    case 'fileChange':
    case 'mcpToolCall':
    case 'dynamicToolCall':
    case 'webSearch':
    case 'collabAgentToolCall':
      return 'tool'
    case 'reasoning':
      return 'reasoning'
    case 'plan':
      return 'plan'
    case 'userMessage':
    case 'hookPrompt':
    case 'functionCallOutput':
      return 'echo'
    case 'imageGeneration':
      return 'image'
    // Chatter: its `path` can point anywhere the agent can read.
    case 'imageView':
      return 'activity'
    case 'contextCompaction':
      return 'compaction'
    case 'sleep':
    case 'enteredReviewMode':
    case 'exitedReviewMode':
      return 'lifecycle'
    default:
      return assertItemExhaustive(type)
  }
}

/**
 * The model's own statement of what memory it used, not an observed read;
 * surfaces must not word it as seen. Malformed parts degrade quietly.
 */
function codexMemoryRecall(citation: unknown): RuntimeEvent | null {
  if (!isRecord(citation)) return null
  const sent = Array.isArray(citation['entries']) ? (citation['entries'] as unknown[]) : []
  const entries: MemoryRecallEntry[] = sent.map((raw) => {
    const lineStart = readNumber(raw, 'lineStart')
    const lineEnd = readNumber(raw, 'lineEnd')
    // Integral, non-negative and in order, or both dropped: `readNumber` only refuses non-finite values.
    const ranged =
      lineStart !== undefined &&
      lineEnd !== undefined &&
      Number.isInteger(lineStart) &&
      Number.isInteger(lineEnd) &&
      lineStart >= 0 &&
      lineEnd >= lineStart
    const note = readString(raw, 'note')
    return {
      path: readString(raw, 'path'),
      ...(ranged ? { lineStart, lineEnd } : {}),
      ...(note ? { note } : {}),
    }
  })
  const threads = Array.isArray(citation['threadIds'])
    ? (citation['threadIds'] as unknown[]).filter((id): id is string => typeof id === 'string')
    : []
  const bound = boundRecall(entries, threads)
  // No usable entry: stay silent rather than emit a bare claim.
  if (bound.entries.length === 0) return null
  return {
    type: 'memory_recall',
    entries: bound.entries,
    ...(bound.dropped ? { dropped: bound.dropped } : {}),
    ...(bound.threadIds.length ? { threadIds: bound.threadIds } : {}),
    ...(bound.threadsDropped ? { threadsDropped: bound.threadsDropped } : {}),
    source: 'memoryCitation',
  }
}

function itemToEvents(item: unknown, phase: 'started' | 'completed', turnId = ''): RuntimeEvent[] {
  if (!isRecord(item)) return [wrapUnknown('codex', item, 'unrecognized', 'malformed item')]
  const type = item['type']
  if (typeof type !== 'string')
    return [wrapUnknown('codex', item, 'unrecognized', 'malformed item')]
  const category = itemCategory(type as ThreadItem['type'])

  if (category === 'message') {
    // Text streams via deltas; the completed item is authoritative, and empty text
    // may still carry questions or recall.
    if (phase !== 'completed') return []
    const text = readField(item, 'text')
    if (typeof text !== 'string') return [wrapUnknown('codex', item, 'unrecognized', type)]
    // Recall goes after the message: the model appends the citation at the end of
    // its reply.
    const recall = codexMemoryRecall(readField(item, 'memoryCitation'))
    // Nothing waits on these: Codex raised no request.
    const questions = asyncQuestionsOf(item)
    // Not every model says which message is the answer; the id lets the turn's ending say it.
    const id = item['phase'] === 'final_answer' ? '' : readString(item, 'id')
    const message: RuntimeEvent = {
      type: 'assistant_message',
      text,
      ...(item['phase'] === 'final_answer'
        ? { phase: 'final' as const }
        : item['phase'] === 'commentary'
          ? { phase: 'commentary' as const }
          : {}),
      ...(turnId && id ? { messageId: `${turnId}/${id}` } : {}),
      ...(questions.length > 0 ? { questions } : {}),
    }
    return recall ? [message, recall] : [message]
  }

  // The item carries no text to show; words come from the summary deltas.
  // `redacted` means withheld, not absent.
  if (category === 'reasoning') {
    return phase === 'started'
      ? [
          { type: 'thinking', phase: 'delta', redacted: true },
          { type: 'activity', phase: 'thinking' },
        ]
      : [{ type: 'thinking', phase: 'complete' }]
  }

  // Codex sends this item on both started and completed with the same id, so only
  // `completed` draws the row; `started` only raises the live activity.
  if (category === 'compaction') {
    if (phase === 'started') return [{ type: 'activity', phase: 'compacting' }]
    const id = readString(item, 'id')
    return [{ type: 'compaction', ...(id ? { compactionId: id } : {}), source: type }]
  }

  // A dispatched agent; see {@link subAgentBirth} for why only one phase produces an event.
  if (category === 'subAgent') {
    if (phase !== 'started') return []
    const event = subAgentBirth(item)
    return event ? [event] : [wrapUnknown('codex', item, 'unrecognized', type)]
  }

  // `steps: []` means not stated by this frame; CodexSessionHandle.restatePlan
  // fills in the saved checklist. `started` has no text yet.
  if (category === 'plan') {
    if (phase !== 'completed') return []
    const body = readString(item, 'text').trim()
    return body
      ? [{ type: 'plan_update', steps: [], body, run: checklistRun([], undefined, body) }]
      : [wrapUnknown('codex', item, 'unrecognized', type)]
  }

  // `result` holds the image as base64 and is not carried. `completed` only:
  // `started` has no `savedPath` yet.
  if (category === 'image') {
    if (phase !== 'completed') return []
    const id = readString(item, 'id')
    if (!id) return [wrapUnknown('codex', withoutImageBytes(item), 'unrecognized', type)]
    // A failed generation made no image; report it rather than draw an image whose
    // file seems lost.
    const failure = readField(item, 'failure')
    if (isRecord(failure)) {
      return [{ type: 'error', message: imageFailureMessage(failure), fatal: false }]
    }
    const savedPath = readString(item, 'savedPath')
    // Bounded: the protocol does not cap `revisedPrompt`.
    const prompt = truncate(readString(item, 'revisedPrompt').trim())
    return [
      {
        type: 'image',
        imageId: id,
        // Unchecked here: CodexSessionHandle.resolveImage resolves or removes it before emit.
        ...(savedPath ? { path: savedPath } : {}),
        ...(prompt ? { prompt } : {}),
      },
    ]
  }

  if (category !== 'tool') return [wrapUnknown('codex', item, category, type)]

  const id = readString(item, 'id')
  if (!id) return [wrapUnknown('codex', item, 'unrecognized', type)]
  const name = toolItemName(type, item)
  const summary = itemSummary(type, item)
  const backgroundId = commandProcessId(type, item)
  const commandRun =
    type === 'commandExecution'
      ? nativeRun('command', {
          input: commandInput(readString(item, 'command'), readString(item, 'cwd')),
          ...(phase === 'started'
            ? { progress: runLine(readString(item, 'aggregatedOutput'), true) ?? 'Running' }
            : {}),
          ...(phase === 'completed'
            ? {
                result:
                  runLine(readString(item, 'aggregatedOutput'), true) ?? readString(item, 'status'),
              }
            : {}),
        })
      : undefined
  if (phase === 'started') {
    const tool = readString(item, 'tool')
    const displayName =
      type === 'dynamicToolCall' || (type === 'mcpToolCall' && readString(item, 'server'))
        ? truncate(tool)
        : ''
    return [
      {
        type: 'tool_call',
        ...(commandRun ? { run: commandRun } : {}),
        id,
        name,
        summary,
        ...(displayName ? { displayName } : {}),
        ...(backgroundId ? { backgroundId } : {}),
      },
    ]
  }
  const outcome = toolOutcome(type, item)
  const settled = resultSummary(type, item, summary)
  // `settled` can be empty, and a template would then start the row with a dash.
  const spoken = [settled, outcome.note].filter(Boolean).join(' — ')
  return [
    {
      type: 'tool_result',
      ...(commandRun?.result ? { run: { result: commandRun.result } } : {}),
      id,
      summary: spoken,
      ok: outcome.ok,
      ...mcpDuration(type, item),
      ...(backgroundId ? { backgroundId } : {}),
    },
    ...collabInputs(type, item),
  ]
}

function collabInputs(type: string, item: Record<string, unknown>): RuntimeEvent[] {
  if (type !== 'collabAgentToolCall' || readString(item, 'tool') !== 'spawnAgent') return []
  const receivers = item['receiverThreadIds']
  if (!Array.isArray(receivers)) return []
  const prompt = readString(item, 'prompt')
  const model = readString(item, 'model')
  return receivers.flatMap((agentId): RuntimeEvent[] =>
    typeof agentId === 'string'
      ? [
          {
            type: 'sub_agent',
            agentId,
            phase: 'progress',
            parentToolCallId: readString(item, 'id'),
            run: nativeRun('agent', {
              input: agentInput(prompt, undefined, model),
            }),
          },
        ]
      : [],
  )
}

/**
 * Provider-measured; a measured 0 is real. Negative is dropped rather than fail
 * validation. Only MCP: reading `durationMs` on commands would change every
 * shell row's duration.
 */
function mcpDuration(type: string, item: Record<string, unknown>): { durationMs?: number } {
  if (type !== 'mcpToolCall') return {}
  const ms = readNumber(item, 'durationMs')
  return ms === undefined || ms < 0 ? {} : { durationMs: ms }
}

/**
 * Join key for the background-terminal list and terminate. Codex sets it on every
 * PTY command, foreground included, so it does not mean background.
 */
function commandProcessId(type: string, item: Record<string, unknown>): string {
  return type === 'commandExecution' ? readString(item, 'processId') : ''
}

/**
 * The fall-through never prints the item type, so an unknown kind cannot look
 * like content.
 */
function itemSummary(type: string, item: Record<string, unknown>): string {
  if (type === 'commandExecution') return truncate(readString(item, 'command') || 'shell command')
  if (type === 'fileChange') return 'file change'
  if (type === 'webSearch') return truncate(readString(item, 'query') || 'web search')
  if (type === 'collabAgentToolCall') return collabSummary(item)
  if (type === 'mcpToolCall' || type === 'dynamicToolCall') return argumentsSummary(item)
  return UNSUMMARISED_TOOL_KIND
}

function asyncQuestionsOf(item: Record<string, unknown>): { title: string; options?: string[] }[] {
  if (readString(item, 'delivery') !== 'async') return []
  const asked = readField(item, 'questions')
  if (!Array.isArray(asked)) return []
  const cut = (text: string, max: number): string =>
    text.length > max ? `${text.slice(0, max - 1)}…` : text
  const questions: { title: string; options?: string[] }[] = []
  for (const one of asked.slice(0, ASKED_QUESTION_LIMITS.questions)) {
    const title = readString(one, 'title').trim()
    if (title === '') continue
    const listed = readField(one, 'options')
    const options = Array.isArray(listed)
      ? listed
          .filter((option): option is string => typeof option === 'string' && option.trim() !== '')
          .slice(0, ASKED_QUESTION_LIMITS.options)
          .map((option) => cut(option, ASKED_QUESTION_LIMITS.optionChars))
      : []
    questions.push({
      title: cut(title, ASKED_QUESTION_LIMITS.titleChars),
      ...(options.length > 0 ? { options } : {}),
    })
  }
  return questions
}

function imageFailureMessage(failure: Record<string, unknown>): string {
  const kind = readString(failure, 'type')
  if (kind === 'usageLimitExceeded') {
    const resetsAt = readField(failure, 'resetsAt')
    const when =
      typeof resetsAt === 'number' && Number.isFinite(resetsAt)
        ? `; it resets at ${new Date(resetsAt * 1000).toISOString()}`
        : ''
    return `codex could not make the image: its usage limit was reached${when}`
  }
  return `codex could not make the image${kind ? ` (${kind})` : ''}`
}

/**
 * Replaces only the base64 image, so boundRaw's size ceiling does not discard
 * the other fields of a malformed item.
 */
function withoutImageBytes(item: Record<string, unknown>): Record<string, unknown> {
  const result = item['result']
  if (typeof result !== 'string') return item
  return { ...item, result: `<${result.length} chars of base64, not carried>` }
}
