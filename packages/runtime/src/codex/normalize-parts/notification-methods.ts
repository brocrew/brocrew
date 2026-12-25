import { wrapUnknown, type RuntimeEvent, type UnknownCategory } from '../../events'
import { isRecord, readField, readNumber, readString } from '../../wire-values'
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

/** The members of `codexErrorInfo` that carry the status a request was answered with, if it was. */
const WITH_A_STATUS = [
  'httpConnectionFailed',
  'responseStreamConnectionFailed',
  'responseStreamDisconnected',
  'responseTooManyFailedAttempts',
]
/** Codex's own words for a connection that broke; the service's sentence takes their place. */
const CONNECTION_BROKE =
  /^(error sending request|transport error|network error|idle timeout|stream closed|websocket closed|connection|failed to connect|IO error|tls )/i

/**
 * How a request failed that Codex tries again, or stopped trying: without an answer, or with an
 * error of the service's own. `undefined` for a refusal, which another try does not change.
 */
function howItFailed(info: unknown, said: string) {
  if (info === 'serverOverloaded')
    return { overloaded: true as const, anotherModelHelps: true as const }
  if (/experiencing high demand/i.test(said)) return { failed: true as const }
  const carrier = WITH_A_STATUS.map((name) => readField(info, name)).find((one) => isRecord(one))
  const status = readNumber(carrier, 'httpStatusCode')
  if (status !== undefined) return status >= 500 ? { failed: true as const } : undefined
  const broke = /^stream disconnected before completion(?:: (.*))?$/s.exec(said)
  if (broke !== null) {
    const why = broke[1] ?? ''
    // A limit, or an answer the service's filter stopped: neither is a fault that passes.
    if (/rate limit|^Incomplete response returned/i.test(why)) return undefined
    return why === '' || CONNECTION_BROKE.test(why) ? {} : { failed: true as const }
  }
  return carrier === undefined ? undefined : {}
}

/** Codex names every request it tries again a lost connection, a service that failed included. */
export function codexUnanswered(params: unknown, said: string) {
  const error = readField(params, 'error')
  const info = readField(error, 'codexErrorInfo')
  const triesAgain = readField(params, 'willRetry') === true
  const how = howItFailed(info, triesAgain ? readString(error, 'additionalDetails') : said)
  if (how === undefined) return {}
  if (!triesAgain) return { unanswered: { ...how, gaveUp: true as const } }
  const [, attempt, of] = /(\d+)\/(\d+)$/.exec(said) ?? []
  return {
    unanswered: {
      ...how,
      ...(attempt !== undefined && { attempt: Number(attempt), of: Number(of) }),
    },
  }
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
