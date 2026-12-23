import { wrapUnknown, type RuntimeEvent, type UnknownCategory } from '../../events'
import { unreached } from '../../internal/unreached'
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
 * Generated methods shown as non-fatal `error` events. {@link ChatterMethod} excludes them,
 * so a method cannot be both a warning and chatter.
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

/** Codex tries a lost connection again; one that got an HTTP status did reach the service. */
export function codexUnreached(params: unknown, said: string) {
  const info = readField(readField(params, 'error'), 'codexErrorInfo')
  const lost = readField(info, 'responseStreamDisconnected')
  if (readField(params, 'willRetry') !== true || readField(lost, 'httpStatusCode') !== null)
    return {}
  const [, attempt, of] = /(\d+)\/(\d+)$/.exec(said) ?? []
  return attempt === undefined ? unreached() : unreached(Number(attempt), Number(of))
}

export function warningMessage(method: string, params: unknown): string {
  const summary = readString(params, 'summary')
  const details = readString(params, 'details')
  const text =
    readString(params, 'message') || (summary && details ? `${summary} — ${details}` : summary)
  return text ? `${method}: ${text}` : method
}

export function rerouteMessage(params: unknown): string {
  const from = readString(params, 'fromModel')
  const to = readString(params, 'toModel')
  const reason = readString(params, 'reason')
  const why = reason ? ` (${reason})` : ''
  if (from && to) return `codex answered this turn with ${to} instead of ${from}${why}`
  if (to) return `codex moved this turn to ${to}${why}`
  return `codex moved this turn to another model${why}`
}

/** At most three `reasons` are shown because the array is unbounded. */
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

/** A new generated method fails the build here until it is classified. */
function assertNotificationExhaustive(method: never): UnknownCategory {
  void method
  return 'unrecognized'
}

/**
 * Category for a notification that maps to no content event. A method outside the generated
 * union and the legacy list is `unrecognized`.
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
    case 'item/reasoning/textDelta':
      return 'reasoning'
    // `item/plan/delta` is experimental and may not match the finished plan.
    case 'item/plan/delta':
      return 'plan'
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
    // `model/verification` stays here: unlike a reroute, it does not change which model answered.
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
    case 'thread/sample/textDelta':
    case 'thread/search/partial':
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
