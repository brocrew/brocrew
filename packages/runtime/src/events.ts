import { z } from 'zod'
import { turnSummarySchema, commandSummarySchema } from './summary-event-schemas'
import {
  sessionEventSchema,
  conversationResetEventSchema,
  turnEventSchema,
  providerTurnSchema,
  statusEventSchema,
  errorEventSchema,
  providerLimitClearSchema,
  providerUsageSchema,
  unknownEventSchema,
  type UnknownCategory,
} from './events-lifecycle'
import {
  assistantDeltaSchema,
  assistantMessageSchema,
  toolCallSchema,
  toolResultSchema,
  thinkingEventSchema,
  activityEventSchema,
  imageEventSchema,
  planUpdateEventSchema,
  subAgentEventSchema,
  contextReadingSchema,
  compactionEventSchema,
  fileChangeEventSchema,
  codeChangePublishedSchema,
} from './events-conversation'
import {
  permissionRequestSchema,
  userInputRequestSchema,
  requestResolvedSchema,
} from './events-requests'
import {
  workflowRunEventSchema,
  backgroundWorkSchema,
  scheduledWorkSchema,
  providerCommandsSchema,
  toolInventorySchema,
  memoryRecallSchema,
} from './events-work'
export type { ProviderRefusal } from './provider-refusal'

export { errorPresentationSchema, MAX_USAGE_WINDOWS } from './events-lifecycle'
export { ASKED_QUESTION_LIMITS, MAX_MEMORY_PATH } from './events-conversation'
export { MAX_PERMISSION_DETAIL_CHARS, boundPermissionDetail } from './events-requests'
export type { ErrorPresentation, UnknownCategory } from './events-lifecycle'
export type { PlanStep } from './events-conversation'

export const runtimeEventSchema = z.discriminatedUnion('type', [
  sessionEventSchema,
  conversationResetEventSchema,
  turnEventSchema,
  turnSummarySchema,
  commandSummarySchema,
  codeChangePublishedSchema,
  providerTurnSchema,
  assistantDeltaSchema,
  assistantMessageSchema,
  toolCallSchema,
  toolResultSchema,
  permissionRequestSchema,
  userInputRequestSchema,
  requestResolvedSchema,
  statusEventSchema,
  errorEventSchema,
  thinkingEventSchema,
  activityEventSchema,
  imageEventSchema,
  planUpdateEventSchema,
  subAgentEventSchema,
  contextReadingSchema,
  compactionEventSchema,
  fileChangeEventSchema,
  workflowRunEventSchema,
  backgroundWorkSchema,
  scheduledWorkSchema,
  providerCommandsSchema,
  toolInventorySchema,
  memoryRecallSchema,
  providerLimitClearSchema,
  providerUsageSchema,
  unknownEventSchema,
])

export type RuntimeEvent = z.infer<typeof runtimeEventSchema>

type ContextReadingEvent = Extract<RuntimeEvent, { type: 'context_reading' }>
export type BackgroundWorkEvent = Extract<RuntimeEvent, { type: 'background_work' }>
export type ScheduledWorkEvent = Extract<RuntimeEvent, { type: 'scheduled_work' }>
export type ScheduleReceipt = NonNullable<ScheduledWorkEvent['receipt']>
export type ToolInventoryEvent = Extract<RuntimeEvent, { type: 'tool_inventory' }>
export type ProviderUsageEvent = Extract<RuntimeEvent, { type: 'provider_usage' }>
export type TurnLimit = NonNullable<Extract<RuntimeEvent, { type: 'turn' }>['limit']>
export type ProviderTurnFailure = NonNullable<
  Extract<RuntimeEvent, { type: 'turn' }>['providerFailure']
>
export type ProviderTurnBlock = NonNullable<Extract<RuntimeEvent, { type: 'turn' }>['blocked']>

/** `unknown` means no provider has reported a reading yet; show it as no reading, never as 0%. */
export type ContextReading = ContextReadingEvent['reading'] | { kind: 'unknown' }

export const RUNTIME_EVENT_TYPES = [
  'session',
  'conversation_reset',
  'turn',
  'turn_summary',
  'command_summary',
  'code_change_published',
  'provider_turn',
  'assistant_delta',
  'assistant_message',
  'tool_call',
  'tool_result',
  'permission_request',
  'user_input_request',
  'request_resolved',
  'status',
  'error',
  'thinking',
  'activity',
  'image',
  'plan_update',
  'sub_agent',
  'context_reading',
  'compaction',
  'file_change',
  'workflow_run',
  'background_work',
  'scheduled_work',
  'provider_commands',
  'tool_inventory',
  'memory_recall',
  'provider_limit_clear',
  'provider_usage',
  'unknown',
] as const

/** Ceiling on an `unknown` event's `raw`, in UTF-8 bytes of its JSON. */
export const MAX_UNKNOWN_RAW_BYTES = 64 * 1024

/**
 * Stands in for a payload too large or unserializable to keep: a description, never a
 * truncated piece. `brobot2Discarded` is a key no provider payload has.
 */
export interface DiscardedPayload {
  brobot2Discarded: true
  /**
   * `unmeasurable`: JSON.stringify threw or returned undefined (circular, throwing getter, BigInt,
   * Symbol).
   */
  reason: 'too-large' | 'unmeasurable'
  label?: string
  /** Its size in UTF-8 bytes of JSON. Absent when the payload could not be measured. */
  bytes?: number
  limitBytes: number
  note: string
}

/** charCodeAt past the end gives NaN, which fails this test, so no bounds check is needed. */
function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/** Not Buffer: this module is bundled into the renderer, which has none. */
function utf8Bytes(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && isLowSurrogate(text.charCodeAt(i + 1))) {
      // A valid surrogate pair is 4 bytes and consumes both halves; an unpaired high surrogate
      // falls through to 3.
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}

/** Called again on stored events, so it must accept its own output. */
export function boundRaw(raw: unknown, label?: string): unknown {
  let json: string | undefined
  try {
    json = JSON.stringify(raw)
  } catch {
    json = undefined // circular, a throwing getter, or a BigInt
  }
  if (json === undefined) {
    // undefined and functions carry nothing, so they pass through unmarked.
    if (raw === undefined || typeof raw === 'function') return raw
    return {
      brobot2Discarded: true,
      reason: 'unmeasurable',
      ...(label ? { label } : {}),
      limitBytes: MAX_UNKNOWN_RAW_BYTES,
      note: 'this payload could not be serialized, so it was dropped rather than carried in a form nothing downstream could read; it is not truncated',
    } satisfies DiscardedPayload
  }
  const bytes = utf8Bytes(json)
  if (bytes <= MAX_UNKNOWN_RAW_BYTES) return raw
  return {
    brobot2Discarded: true,
    reason: 'too-large',
    ...(label ? { label } : {}),
    bytes,
    limitBytes: MAX_UNKNOWN_RAW_BYTES,
    note: `this payload was ${bytes} bytes, over the ${MAX_UNKNOWN_RAW_BYTES}-byte ceiling on unknown payloads, and was DROPPED — not truncated. The provider writes its own verbatim record to its session file on disk, and the bytes are there for as long as that file is kept.`,
  } satisfies DiscardedPayload
}

/**
 * Validates an event an adapter built; a malformed one becomes a degraded `unknown`. Never
 * throws. Do not pass raw provider payloads: one shaped like a real variant would be accepted.
 * Use wrapUnknown for those.
 */
export function toRuntimeEvent(provider: string, candidate: unknown): RuntimeEvent {
  const parsed = parseRuntimeEvent(candidate)
  if (parsed.ok) return parsed.event
  // Goes through degradeEvent, as toWireEvent does, so an erasure looks the same from either path.
  return degradeEvent(provider, candidate)
}

/**
 * safeParse can throw: picking a union arm reads `.type` unguarded, so a throwing getter or
 * revoked Proxy escapes. Caught here. `reason` is for logs.
 */
export function parseRuntimeEvent(
  candidate: unknown,
): { ok: true; event: RuntimeEvent } | { ok: false; reason: string } {
  let parsed: ReturnType<typeof runtimeEventSchema.safeParse>
  try {
    parsed = runtimeEventSchema.safeParse(candidate)
  } catch (error) {
    return { ok: false, reason: `reading the candidate threw: ${String(error)}` }
  }
  if (parsed.success) return { ok: true, event: parsed.data }
  return {
    ok: false,
    reason: parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'} ${issue.code}`)
      .join('; '),
  }
}

/** Prefixed onto the claimed type in an erased event's label. The live smoke matches on it. */
export const DEGRADED_LABEL_PREFIX = 'degraded:'

/** Label for an erased event whose type is not echoed; `degradedFrom` is then unset. */
export const DEGRADED_UNNAMED = `${DEGRADED_LABEL_PREFIX}<unnamed>`

/** Echoes a type only if it looks like one of ours, since it reaches logs and the UI. */
const DEGRADED_TYPE_PATTERN = /^[a-z][a-z_]{0,63}$/

/**
 * Replaces our own event that failed its schema with an `unknown` that records what it claimed
 * to be (label and degradedFrom from one value). The wire passes a cloneable projection as
 * `raw`; the type is still read from the original. Never throws.
 */
export function degradeEvent(
  provider: string,
  candidate: unknown,
  raw: unknown = candidate,
): RuntimeEvent {
  const named = degradedTypeOf(candidate)
  const label = named === undefined ? DEGRADED_UNNAMED : `${DEGRADED_LABEL_PREFIX}${named}`
  const event: Extract<RuntimeEvent, { type: 'unknown' }> = {
    type: 'unknown',
    provider,
    // An erasure is a field on `unknown`, not a new category, so existing category switches need no
    // change.
    category: 'unrecognized',
    label,
    raw: boundRaw(raw, label),
  }
  if (named !== undefined) event.degradedFrom = named
  return event
}

/** The candidate's own `type`, if it is readable and looks like a name. Never throws. */
function degradedTypeOf(candidate: unknown): string | undefined {
  let type: unknown
  try {
    // Reading a property can throw on a hostile candidate (getter, revoked proxy).
    if (typeof candidate !== 'object' || candidate === null) return undefined
    type = (candidate as Record<string, unknown>)['type']
  } catch {
    return undefined
  }
  return typeof type === 'string' && DEGRADED_TYPE_PATTERN.test(type) ? type : undefined
}

/**
 * Wraps an unmapped provider payload as `unknown` without interpreting it, so it cannot pass
 * as a real event. The default category, `unrecognized`, is the loud one. A label starting
 * with our degraded prefix is neutralised.
 */
export function wrapUnknown(
  provider: string,
  raw: unknown,
  category: UnknownCategory = 'unrecognized',
  label?: string,
): RuntimeEvent {
  const shown = label === undefined ? undefined : reserveDegradedPrefix(label)
  const event: Extract<RuntimeEvent, { type: 'unknown' }> = {
    type: 'unknown',
    provider,
    category,
    raw: boundRaw(raw, shown),
  }
  if (shown) event.label = shown
  if (category === 'unrecognized') console.warn('Unmodeled provider event', event)
  return event
}

/**
 * `label` is provider text; a provider kind starting with `degraded:` would look like our
 * erasure marker, so it is prefixed rather than dropped.
 */
function reserveDegradedPrefix(label: string): string {
  return label.startsWith(DEGRADED_LABEL_PREFIX) ? `provider:${label}` : label
}
