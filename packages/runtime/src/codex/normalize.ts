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
 * Normalize one `codex app-server` notification into content `RuntimeEvent`s (assistant deltas and
 * messages, tool calls and results, informational errors). Unmapped methods become `unknown{raw}`.
 *
 * Lifecycle is not emitted here: the `session` event comes from the `thread/start`/`resume` response
 * and the turn terminal from `SessionMachine` via {@link codexTurnOutcome}. `turn/started` binds
 * nothing; the id comes from the `turn/start` response, and the handle re-sends a requested interrupt
 * on `turn/started` because Codex refuses one before the turn runs.
 *
 * Pure except for `watch`: `account/rateLimits/updated` is a sparse update over earlier frames, so
 * judging it needs the handle's {@link RateLimitWatch}. Omitting `watch` gives the per-frame reading.
 */
export function normalizeNotification(
  method: string,
  params: unknown,
  watch?: RateLimitWatch,
): RuntimeEvent[] {
  switch (method) {
    case 'item/agentMessage/delta': {
      // A well-formed empty delta is a no-op; a missing or non-string `delta` is surfaced.
      const raw = readField(params, 'delta')
      if (typeof raw !== 'string') return [unrecognized(method, params)]
      return raw ? [{ type: 'assistant_delta', text: raw }] : []
    }

    case 'item/started':
      return itemToEvents(readField(params, 'item'), 'started')

    case 'item/completed':
      return itemToEvents(readField(params, 'item'), 'completed')

    // Reasoning summary stream. Reasoning items arrive empty unless the turn asks for
    // `TurnStartParams.summary`; the server never delivers `content`, so only a summary reaches the UI.
    case 'item/reasoning/summaryTextDelta': {
      const delta = readField(params, 'delta')
      if (typeof delta !== 'string') return [unrecognized(method, params)]
      return delta ? [{ type: 'thinking', phase: 'delta', text: delta }] : []
    }

    // A delta with no text and no count marks the boundary between summary parts; it separates the
    // parts already shown and never starts a block of its own.
    case 'item/reasoning/summaryPartAdded':
      return [{ type: 'thinking', phase: 'delta' }]

    // Working checklist. Codex states the whole plan each time, matching the neutral event's replace
    // contract, so no state is kept. `item/plan/delta` stays chatter: the protocol marks it experimental
    // and says concatenated deltas need not match the completed plan.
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
      // `explanation` is null while the plan is in progress; keep absence as absence.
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

    // Context window fill. Uses `last`, never `total`: `total.totalTokens` is cumulative billing and
    // can exceed `modelContextWindow`, while `last.totalTokens` is what is in the window now.
    // `modelContextWindow` is `number | null`; a value <= 0 counts as absent so no ratio divides by zero.
    case 'thread/tokenUsage/updated': {
      const usage = readField(readField(params, 'tokenUsage'), 'last')
      const used = readNumber(usage, 'totalTokens')
      // An unreadable count is a malformed first-class method, kept loud rather than chatter.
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

    // Compaction notification. It carries no magnitudes and none are invented. The protocol marks it
    // deprecated in favour of the `ContextCompaction` item ({@link itemToEvents}), but older app-servers
    // still send it.
    case 'thread/compacted':
      return [{ type: 'compaction', source: method }]

    // What the turn did to the working tree. `turn/diff/updated` carries one git-format unified diff of
    // per-file sections ({@link parseUnifiedDiff} splits it, including renames shown as a header with two
    // paths). Each payload is a full snapshot, so the consumer folds by path.
    // `item/fileChange/patchUpdated` is declared in the protocol but is not the source used.
    case 'turn/diff/updated': {
      const diff = readString(params, 'diff')
      // A payload with no readable diff is a malformed first-class method, not chatter.
      if (!diff) return [unrecognized(method, params)]
      const parsed = parseUnifiedDiff(diff)
      // Not a git diff: keep it loud and lossless rather than report zero changes.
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
      // `codexErrorInfo: "unauthorized"` marks a rejected credential delivered as turn output.
      return [
        {
          type: 'error',
          message,
          fatal: false,
          ...(isCodexUnauthorized(turnError) ? { cause: 'auth' as const } : {}),
        },
      ]
    }

    // Content-gated: routine rate-limit frames stay chatter; a throttle the user is feeling is surfaced.
    case 'account/rateLimits/updated': {
      const snapshot = readField(params, 'rateLimits')
      // With a watch, merged against earlier frames and silent on repeats; without, the per-frame reading.
      const pressure = watch ? watch.observe(snapshot) : rateLimitPressure(snapshot)
      // Every reading, near a limit or not, becomes a `provider_usage` for the Providers screen, taken
      // from the merged bucket so a sparse frame does not look like a window that lost its reset.
      const usage = rateLimitUsage(watch ? watch.lastReading() : { snapshot, mainLimitId: null })
      // The quiet half returns chatter directly because nothing follows this switch.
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

    // Surfaced whenever it fires: `ModelRerouteReason` has one member, `highRiskCyberActivity`, so a
    // reroute is never routine. `codex-runtime.ts` merges `toModel` into the agent info; this says why.
    case 'model/rerouted':
      return [{ type: 'error', message: rerouteMessage(params), fatal: false }]

    // Lifecycle is owned by the handle and machine.
    case 'turn/started':
    case 'turn/completed':
    case 'thread/started':
    case 'thread/closed':
      return []

    default:
      // Warnings surface as non-fatal `error` events; only a real fatal ends the turn.
      if (isWarningMethod(method)) {
        return [{ type: 'error', message: warningMessage(method, params), fatal: false }]
      }
      // Wrapped raw payload, classified by method so recognized streams stay quiet.
      return [wrapUnknown('codex', { method, params }, notificationCategory(method), method)]
  }
}

/**
 * Codex plan-step status to the neutral one, exhaustive over the generated `TurnPlanStepStatus`.
 * `null` means unreadable, and the caller drops the entire plan on it.
 */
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

/** A Map for the same inherited-read reason as {@link LEGACY_METHOD_CATEGORIES}. */
const TOOL_ITEM_NAMES = new Map<string, string>([
  ['commandExecution', 'shell'],
  ['fileChange', 'apply_patch'],
  ['mcpToolCall', 'mcp'],
  ['webSearch', 'web_search'],
  ['dynamicToolCall', 'tool'],
  ['collabAgentToolCall', 'collab'],
])

/**
 * The provider's qualified name: MCP uses `mcp__server__tool`, dynamic calls `namespace__tool`. Keep
 * both server and tool, or the generic label for a malformed item, so a missing half never names
 * another server.
 */
function toolItemName(type: string, item: Record<string, unknown>): string {
  // Dynamic tools use their declared namespace, without the MCP prefix.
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
    // Bounded because `server` and `tool` come from third-party MCP servers and the event is cloned
    // across IPC and ledger writes. A plain `truncate`: an over-long name is a broken server.
    if (server && tool) return truncate(`mcp__${server}__${tool}`)
  }
  return TOOL_ITEM_NAMES.get(type) ?? 'tool'
}

/**
 * Whether an item `type` is a tool item, the same judgement as {@link itemCategory}, exported so
 * callers counting tool calls do not keep a second list.
 */
export function isCodexToolItem(type: string): boolean {
  return itemCategory(type as ThreadItem['type']) === 'tool'
}

/** Compile-time exhaustiveness: a new `ThreadItem['type']` fails the build until classified. */
function assertItemExhaustive(type: never): UnknownCategory {
  void type // reachable at runtime only for an unrecognized `type` string → genuinely unknown
  return 'unrecognized'
}

/**
 * Coverage category for every `ThreadItem` kind. `tool` and `message` kinds map to real events; the
 * rest are classified into a neutral {@link UnknownCategory} so the UI can quiet them. An
 * unrecognized `type` string falls through to `unrecognized`.
 */
function itemCategory(
  type: ThreadItem['type'],
): 'message' | 'tool' | 'subAgent' | 'image' | 'compaction' | UnknownCategory {
  switch (type) {
    case 'agentMessage':
      return 'message'
    // A dispatched agent is first-class and stays out of the `activity` list below.
    case 'subAgentActivity':
      return 'subAgent'
    case 'commandExecution':
    case 'fileChange':
    case 'mcpToolCall':
    case 'dynamicToolCall':
    case 'webSearch':
    case 'collabAgentToolCall':
      return 'tool'
    // No dedicated event, but recognized: classified, never dropped (raw is carried).
    case 'reasoning':
      return 'reasoning'
    // The plan document becomes `plan_update{body}` in {@link itemToEvents}; this only files a
    // malformed one, beside the `item/plan/delta` chatter.
    case 'plan':
      return 'plan'
    // Our own input reflected back; `functionCallOutput` answers a `toolOutput` this app never sends.
    case 'userMessage':
    case 'hookPrompt':
    case 'functionCallOutput':
      return 'echo'
    // The provider writes a generated image to a file and names it on the wire.
    case 'imageGeneration':
      return 'image'
    // `imageView` stays chatter: it is an image the agent looked at, and its `path` can point anywhere
    // the agent can read.
    case 'imageView':
      return 'activity'
    // Context was dropped; the `contextCompaction` item is the path that runs.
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
 * `agentMessage.memoryCitation` to the neutral `memory_recall` event. The model appends an
 * `<oai-mem-citation>` block to its reply and the app-server parses it into `{entries, threadIds}`,
 * so this is the model's own statement of what it used, not an observation of a read; surfaces must
 * not word it as seen.
 *
 * Malformed input degrades quietly because the shape is not under this app's control: a non-record
 * (including `null`, meaning no memory was consulted) yields no event, an entry without a usable
 * `path` is dropped and counted, a range whose numbers are not both usable is dropped while the entry
 * keeps its path and note, and a citation with nothing left emits nothing.
 */
function codexMemoryRecall(citation: unknown): RuntimeEvent | null {
  if (!isRecord(citation)) return null
  const sent = Array.isArray(citation['entries']) ? (citation['entries'] as unknown[]) : []
  const entries: MemoryRecallEntry[] = sent.map((raw) => {
    const lineStart = readNumber(raw, 'lineStart')
    const lineEnd = readNumber(raw, 'lineEnd')
    // Both numbers must be integral and in order, or neither: `readNumber` only refuses non-finite values.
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
  // Nothing survived: stay silent rather than emit a bare claim.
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

function itemToEvents(item: unknown, phase: 'started' | 'completed'): RuntimeEvent[] {
  // A malformed item (not a record, or no string `type`) is surfaced loudly, not dropped.
  if (!isRecord(item)) return [wrapUnknown('codex', item, 'unrecognized', 'malformed item')]
  const type = item['type']
  if (typeof type !== 'string')
    return [wrapUnknown('codex', item, 'unrecognized', 'malformed item')]
  const category = itemCategory(type as ThreadItem['type'])

  if (category === 'message') {
    // agentMessage: the streamed text arrives via `item/agentMessage/delta`; the
    // completed item carries the authoritative message, including an empty string.
    // Missing or non-string text is malformed; empty text may still carry questions or recall.
    if (phase !== 'completed') return []
    const text = readField(item, 'text')
    if (typeof text !== 'string') return [wrapUnknown('codex', item, 'unrecognized', type)]
    // Placed after the message: the model appends the citation as the last content of its reply, and
    // an event emitted first would land above the answer when nothing streamed and below it when
    // something did, since the fold finalizes a streamed block in place.
    const recall = codexMemoryRecall(readField(item, 'memoryCitation'))
    // Questions from an async message, for a surface to draw as choices ({@link asyncQuestionsOf});
    // nothing waits on them because Codex raised no request.
    const questions = asyncQuestionsOf(item)
    const message: RuntimeEvent = {
      type: 'assistant_message',
      text,
      ...(item['phase'] === 'final_answer'
        ? { phase: 'final' as const }
        : item['phase'] === 'commentary'
          ? { phase: 'commentary' as const }
          : {}),
      ...(questions.length > 0 ? { questions } : {}),
    }
    return recall ? [message, recall] : [message]
  }

  // The reasoning item carries no usable text (`summary`/`content` are empty on it), so it only states
  // that reasoning is happening or stopped. `redacted` means withheld rather than absent; the summary
  // deltas supply the words when the turn asked for them.
  if (category === 'reasoning') {
    return phase === 'started'
      ? [
          { type: 'thinking', phase: 'delta', redacted: true },
          { type: 'activity', phase: 'thinking' },
        ]
      : [{ type: 'thinking', phase: 'complete' }]
  }

  // Context was dropped. Codex opens and closes this item with the same id, so only `completed`
  // draws the boundary row, or one compaction would count twice; `compactionId` is kept for folding
  // older ledgers. `started` raises the live `compacting` activity without a row, since an activity
  // describes the present and the `completed` row ends it. The item is `{type, id}` only, so the
  // event carries no magnitudes.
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

  // The plan document, distinct from the checklist above. It becomes `plan_update.body`, the same
  // field Claude's `ExitPlanMode.input.plan` lands in. `steps: []` here means "not stated by this
  // frame", not "no checklist": every `plan_update` is meant to state the complete list, so
  // `CodexSessionHandle.restatePlan` fills it in, keeping this layer a translation of one frame.
  // `started` is skipped because its `text` is empty before any delta lands; a `completed` plan with no
  // text is malformed and stays loud.
  if (category === 'plan') {
    if (phase !== 'completed') return []
    const body = readString(item, 'text').trim()
    return body
      ? [{ type: 'plan_update', steps: [], body, run: checklistRun([], undefined, body) }]
      : [wrapUnknown('codex', item, 'unrecognized', type)]
  }

  // A generated image. The item's `result` is the whole PNG as base64, so only `id`, `savedPath` and
  // `revisedPrompt` are read and the bytes are never copied or serialized. `completed` only: the
  // `started` item has no `savedPath` yet, so it could not resolve.
  if (category === 'image') {
    if (phase !== 'completed') return []
    const id = readString(item, 'id')
    // A malformed item drops `result` first, so the other fields survive `wrapUnknown`'s size ceiling
    // instead of the whole payload being replaced by an erasure marker.
    if (!id) return [wrapUnknown('codex', withoutImageBytes(item), 'unrecognized', type)]
    // A failed generation (`ImageGenerationItem.failure`) made no image; say that as a non-fatal error
    // rather than draw an image whose file seems lost.
    const failure = readField(item, 'failure')
    if (isRecord(failure)) {
      return [{ type: 'error', message: imageFailureMessage(failure), fatal: false }]
    }
    const savedPath = readString(item, 'savedPath')
    // Bounded like every provider string that becomes a summary line: the event is persisted and
    // cloned across IPC, and the protocol does not cap `revisedPrompt`.
    const prompt = truncate(readString(item, 'revisedPrompt').trim())
    return [
      {
        type: 'image',
        imageId: id,
        // Not checked here because this function is pure; `CodexRuntime` resolves or removes the path
        // before the event is emitted ({@link CodexSessionHandle.resolveImage}).
        ...(savedPath ? { path: savedPath } : {}),
        ...(prompt ? { prompt } : {}),
      },
    ]
  }

  // Kinds with no dedicated event carry their full payload as a classified `unknown{raw}`.
  if (category !== 'tool') return [wrapUnknown('codex', item, category, type)]

  // A known tool kind missing its `id` is malformed and surfaced.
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
  // The reason travels with the result so a fail-closed card explains itself.
  const outcome = toolOutcome(type, item)
  // What came back, where the kind sends it: other kinds repeat the call's summary, which is right
  // for a command but not for an MCP call, matching Claude's `tool_result.summary` from the output.
  const settled = resultSummary(type, item, summary)
  // Joined rather than interpolated: `settled` can be empty (a whitespace-only provider string after
  // {@link oneLine}), and interpolation would open the row with a dangling dash.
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
 * How long an MCP tool call took, as the provider measured it. This excludes the JSON-RPC framing and
 * host event pump that `ToolEntry.took` includes. A measured `0` is real, so test `!== undefined`; a
 * negative value is refused here so it costs its own field rather than failing event validation.
 * Only `mcpToolCall` is read: `commandExecution` and `dynamicToolCall` also declare `durationMs`, but
 * reading them would change the duration shown on every shell row.
 */
function mcpDuration(type: string, item: Record<string, unknown>): { durationMs?: number } {
  if (type !== 'mcpToolCall') return {}
  const ms = readNumber(item, 'durationMs')
  return ms === undefined || ms < 0 ? {} : { durationMs: ms }
}

/**
 * The PTY process id behind a Codex command (`commandExecution.processId`). It is the join key for
 * `ThreadBackgroundTerminal` and `ThreadBackgroundTerminalsTerminateParams`, so the card can later stop
 * the process. Its presence does not mean the command runs in the background: Codex attaches one to
 * every PTY-backed command, including foreground ones. Only commands carry it.
 */
function commandProcessId(type: string, item: Record<string, unknown>): string {
  return type === 'commandExecution' ? readString(item, 'processId') : ''
}

/**
 * What a tool row says it is doing, one branch per tool kind. `mcpToolCall` and `dynamicToolCall` read
 * their `arguments` (present on both `item/started` and `item/completed`; the answer is null until
 * completion) and `mcpResultSummary` or `dynamicResultSummary`, in `normalize-parts/tool-results.ts`,
 * reads the answer. The fall-through never prints the item type: an unrecognized kind must not look
 * like content.
 */
function itemSummary(type: string, item: Record<string, unknown>): string {
  if (type === 'commandExecution') return truncate(readString(item, 'command') || 'shell command')
  if (type === 'fileChange') return 'file change'
  if (type === 'webSearch') return truncate(readString(item, 'query') || 'web search')
  if (type === 'collabAgentToolCall') return collabSummary(item)
  // One helper for both kinds: they declare the same `arguments` field and must read alike.
  if (type === 'mcpToolCall' || type === 'dynamicToolCall') return argumentsSummary(item)
  return UNSUMMARISED_TOOL_KIND
}

/**
 * The questions an `agentMessage` asked without waiting (`delivery: "async"` with
 * `questions: [{title, options}]`), bounded by {@link ASKED_QUESTION_LIMITS}. Empty for every other
 * message and for a malformed entry.
 */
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

/** A failed image generation in Codex's own terms: which limit, and when it resets if it said. */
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
 * The same item with its base64 image replaced by a description of it, for surfacing a malformed
 * `imageGeneration` as `unknown{raw}`. Every other field is kept; {@link boundRaw} would erase them all.
 */
function withoutImageBytes(item: Record<string, unknown>): Record<string, unknown> {
  const result = item['result']
  if (typeof result !== 'string') return item
  return { ...item, result: `<${result.length} chars of base64, not carried>` }
}
