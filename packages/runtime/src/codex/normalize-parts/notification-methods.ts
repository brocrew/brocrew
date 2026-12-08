import { wrapUnknown, type RuntimeEvent, type UnknownCategory } from '../../events'
import { readField, readString } from '../../wire-values'
import type { ServerNotification } from '../protocol/ServerNotification'

/**
 * Methods {@link normalizeNotification} handles itself. Excluding them keeps {@link notificationCategory}
 * exhaustive over its own methods. Keep this list in step with the switch: a `case` missing here leaves
 * a dead classifier arm that still satisfies exhaustiveness.
 */
type FirstClassMethod =
  | 'error'
  | 'item/agentMessage/delta'
  | 'item/started'
  | 'item/completed'
  | 'item/reasoning/summaryTextDelta'
  | 'item/reasoning/summaryPartAdded'
  | 'turn/plan/updated'
  | 'thread/tokenUsage/updated'
  | 'thread/compacted'
  | 'turn/diff/updated'
  | 'account/rateLimits/updated'
  | 'model/rerouted'
  | 'model/safetyBuffering/updated'
  | 'turn/started'
  | 'turn/completed'
  | 'thread/started'
  | 'thread/closed'

/**
 * Generated methods that report a problem rather than progress. They surface as non-fatal `error`
 * events (a `guardianWarning` may be security-relevant) and never end the session or turn.
 * {@link isWarningMethod} dispatches from this array and {@link ChatterMethod} excludes it, so a
 * method cannot be both a warning and chatter.
 */
const WARNING_METHODS = [
  'warning',
  'guardianWarning',
  'configWarning',
  'deprecationNotice',
  'windows/worldWritableWarning',
  'thread/realtime/error',
] as const

type WarningMethod = (typeof WARNING_METHODS)[number]

/**
 * Compile-time proof that every entry above is a real generated method; a typo or a method dropped by
 * a protocol bump fails the build (the array is a runtime list, so `Exclude` alone would not).
 */
const WARNING_METHODS_ARE_GENERATED: WarningMethod extends ServerNotification['method']
  ? true
  : never = true

export function isWarningMethod(method: string): method is WarningMethod {
  void WARNING_METHODS_ARE_GENERATED
  return (WARNING_METHODS as readonly string[]).includes(method)
}

/**
 * A readable line for a warning: the method plus the payload's `message`, or `summary` (+ `details`).
 * A payload with no text degrades to the method name alone.
 */
export function warningMessage(method: string, params: unknown): string {
  const summary = readString(params, 'summary')
  const details = readString(params, 'details')
  const text =
    readString(params, 'message') || (summary && details ? `${summary} — ${details}` : summary)
  return text ? `${method}: ${text}` : method
}

/**
 * The line for a model the provider swapped mid-request. The reason is quoted verbatim rather than
 * paraphrased; a payload missing a name says only what it has.
 */
export function rerouteMessage(params: unknown): string {
  const from = readString(params, 'fromModel')
  const to = readString(params, 'toModel')
  const reason = readString(params, 'reason')
  const why = reason ? ` (${reason})` : ''
  if (from && to) return `codex answered this turn with ${to} instead of ${from}${why}`
  if (to) return `codex moved this turn to ${to}${why}`
  return `codex moved this turn to another model${why}`
}

/**
 * What a safety-buffering pause says: the provider's own `reasons` strings, quoted, at most three
 * because the array is unbounded, plus `fasterModel` when offered. Nothing here selects that model.
 */
export function safetyBufferingMessage(params: unknown): string {
  const reasons = readField(params, 'reasons')
  const listed = Array.isArray(reasons)
    ? reasons.filter((reason): reason is string => typeof reason === 'string' && reason !== '')
    : []
  const why = listed.length > 0 ? ` (${listed.slice(0, 3).join(', ')})` : ''
  const faster = readString(params, 'fasterModel')
  const instead = faster ? `; codex offers ${faster} as a faster alternative` : ''
  return `codex is holding this turn for a safety check${why} — generation may pause${instead}`
}

/** Every generated notification method that classification must account for. */
type ChatterMethod = Exclude<ServerNotification['method'], FirstClassMethod | WarningMethod>

/**
 * Methods the current protocol no longer declares but an older app-server may still send. They are
 * matched before the generated-union switch so legacy tolerance never weakens its exhaustiveness.
 */
const LEGACY_METHOD_CATEGORIES = new Map<string, UnknownCategory>([
  ['contextCompacted', 'lifecycle'], // superseded by the generated `thread/compacted`
])

/**
 * Compile-time exhaustiveness over the generated notification methods, mirroring
 * {@link assertItemExhaustive}: a new protocol method fails the build until classified. At runtime it
 * is reached only by a method outside the generated union, which stays loud.
 */
function assertNotificationExhaustive(method: never): UnknownCategory {
  void method
  return 'unrecognized'
}

/**
 * Category for a notification recognized by name but not mapped to a content event (high-volume
 * streams such as reasoning and plan deltas). The payload is kept; anything outside the generated
 * union is `unrecognized` and stays loud.
 */
export function notificationCategory(method: string): UnknownCategory {
  // A `Map`, not a record: an object lookup would return inherited members for names like
  // `toString`, yielding a non-category value.
  const legacy = LEGACY_METHOD_CATEGORIES.get(method)
  if (legacy) return legacy
  // The cast lives here at the boundary, not in the switch's `default`, where `as never` would
  // defeat the exhaustiveness guard.
  return generatedNotificationCategory(method as ChatterMethod)
}

function generatedNotificationCategory(method: ChatterMethod): UnknownCategory {
  switch (method) {
    // Reasoning. The summary streams are first-class and must stay out of this switch: removing one
    // from `FirstClassMethod` makes the switch fail `assertNotificationExhaustive`.
    case 'item/reasoning/textDelta':
      return 'reasoning'
    // Plan text as it is written. `turn/plan/updated` is first-class and stays out of this switch;
    // `item/plan/delta` is experimental and may not match the finished plan.
    case 'item/plan/delta':
      return 'plan'
    // Work in progress: output streams, tool/hook/search/realtime progress.
    case 'hook/started':
    case 'hook/completed':
    case 'item/autoApprovalReview/started':
    case 'item/autoApprovalReview/completed':
    case 'autoApprovalReview/strictReviewRequired':
    case 'command/exec/outputDelta':
    case 'process/outputDelta':
    case 'process/exited':
    case 'item/commandExecution/outputDelta':
    case 'item/commandExecution/terminalInteraction':
    case 'item/fileChange/outputDelta':
    case 'item/fileChange/patchUpdated':
    case 'item/mcpToolCall/progress':
    case 'externalAgentConfig/import/progress':
    case 'externalAgentConfig/import/completed':
    case 'fs/changed':
    case 'fuzzyFileSearch/sessionUpdated':
    case 'fuzzyFileSearch/sessionCompleted':
    case 'thread/realtime/itemAdded':
    case 'thread/realtime/transcript/delta':
    case 'thread/realtime/transcript/done':
    case 'thread/realtime/outputAudio/delta':
    case 'thread/realtime/item/started':
    case 'thread/realtime/item/transcript/delta':
    case 'thread/realtime/item/completed':
    case 'mcpServer/event/stream/notification':
      return 'activity'
    // Our own request reflected back, or the raw provider response.
    case 'rawResponseItem/completed':
    case 'rawResponse/completed':
      return 'echo'
    // Session, thread, account and model housekeeping. `thread/compacted`, `thread/tokenUsage/updated`,
    // `account/rateLimits/updated` and `model/rerouted` are handled first-class and must stay out of this
    // switch. `model/verification` stays chatter: `trustedAccessForCyber` changes no fact the user chose,
    // unlike a reroute, which changes which model answered.
    case 'thread/status/changed':
    case 'thread/archived':
    case 'thread/deleted':
    case 'thread/unarchived':
    case 'skills/changed':
    case 'thread/name/updated':
    case 'thread/goal/updated':
    case 'thread/goal/cleared':
    case 'thread/environment/connected':
    case 'thread/environment/disconnected':
    case 'thread/settings/updated':
    case 'serverRequest/resolved':
    case 'mcpServer/oauthLogin/completed':
    case 'mcpServer/startupStatus/updated':
    case 'account/updated':
    case 'app/list/updated':
    case 'remoteControl/status/changed':
    case 'model/verification':
    case 'turn/moderationMetadata':
    case 'thread/realtime/started':
    case 'thread/realtime/sdp':
    case 'thread/realtime/closed':
    case 'windowsSandbox/setupCompleted':
    case 'account/login/completed':
    case 'account/gatewayOAuth/changed':
    case 'modelProvider/authRecoveryStarted':
    case 'modelProvider/authRecoveryCompleted':
    case 'thread/reverted':
    case 'thread/attachment/updated':
    case 'thread/queue/changed':
    case 'project/changed':
    case 'thread/project/updated':
    case 'thread/readState/changed':
    case 'thread/section/changed':
    case 'thread/prediction/updated':
      return 'lifecycle'
    default:
      return assertNotificationExhaustive(method)
  }
}

/**
 * A notification recognized by name whose payload could not be read; surfaced loud because a
 * malformed first-class method is a fact about the provider, not chatter.
 */
export function unrecognized(method: string, params: unknown): RuntimeEvent {
  return wrapUnknown('codex', { method, params }, 'unrecognized', method)
}
