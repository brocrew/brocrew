import { LINK_INTERRUPTED, RemoteCallError, type RemoteLink } from '@brobot2/shared/remote-link'
import { AnswerRefused, type AnswerRefusal } from '../answer-refused'
import { AuthUnavailableError } from '../internal/auth'
import { onItsChain, ResumeError, StartFailed, StartRefused, type AgentRuntime } from '../runtime'
import { TurnInProgress } from '../turn-in-progress'
import type { Provider } from '@brobot2/shared'
import type { SessionRef } from '../session-ref'

/** The client lost delivery while the session may still be running on its server. */
export class RemoteSessionDisconnected extends Error {
  constructor(
    cause: Error,
    /** The link was lost while a message was on its way to the server, so it may have arrived. */
    readonly mayHaveArrived = false,
  ) {
    super(cause.message, { cause })
    this.name = 'RemoteSessionDisconnected'
  }
}

/** Whether words were on their way to a server when its link was lost, so they may have arrived. */
export const mayHaveArrived = (error: unknown): boolean =>
  error instanceof RemoteSessionDisconnected && error.mayHaveArrived

/** The server a launch or a send needed could not be reached: the link to it was lost. */
export class ServerNotReached extends Error {
  /** What the link said as it closed; null when this failure did not come from the link. */
  readonly said: string | null
  constructor(message: string, options?: { readonly cause?: unknown; readonly said?: string }) {
    super(message, options)
    this.name = 'ServerNotReached'
    this.said = options?.said ?? null
  }
}

/** A call that failed because its link to a server was lost, as a server not reached; else null. */
export function aServerLostBy(link: RemoteLink, error: unknown): ServerNotReached | null {
  if (!link.lost(error)) return null
  const { message } = error as Error
  return new ServerNotReached(message, { cause: error, ...linkSaid(message) })
}

/** What the link said as it closed, when it gave a reason of its own. */
function linkSaid(message: string): { readonly said?: string } {
  return message === LINK_INTERRUPTED ? {} : { said: message }
}

/** A server this failure, or one it wraps, could not reach, with what its link said; else null. */
export function aServerNotReached(error: unknown): { readonly said: string | null } | null {
  const unreached = onItsChain(error, ServerNotReached)
  if (unreached !== null) return { said: unreached.said }
  const lost = onItsChain(error, RemoteSessionDisconnected)
  return lost === null ? null : { said: linkSaid(lost.message).said ?? null }
}

/** The errno facts and causes the app reads, kept only when the host is on the app's machine. */
const ERRNO_FIELDS = ['code', 'syscall', 'path'] as const
const DEEPEST_CAUSE = 16

function kindOf(error: unknown): Record<string, unknown> {
  if (error instanceof ResumeError)
    return { kind: 'resume', ref: error.ref, noSuchSession: error.noSuchSession }
  if (error instanceof AnswerRefused) return { kind: 'answer', refusal: error.refusal }
  if (error instanceof TurnInProgress) return { kind: 'busy' }
  if (error instanceof StartRefused)
    return {
      kind: 'start-refused',
      said: error.said,
      requiredToolsTimedOut: error.requiredToolsTimedOut,
      isOurWords: error.isOurWords,
      byItsConnection: error.byItsConnection,
    }
  if (error instanceof StartFailed)
    return { kind: 'start-failed', printed: error.printed, programEnded: error.programEnded }
  if (error instanceof AuthUnavailableError) return { kind: 'auth', provider: error.provider }
  return {}
}

/**
 * The failure classes the app tells apart by type, by the name each gives itself. A host on the
 * app's machine names every failure, and the app's end builds again each one it is given here.
 */
export type FailureTypes = Readonly<
  Record<string, new (message: string, options?: { readonly cause?: unknown }) => Error>
>

function machineFacts(error: unknown, depth: number): Record<string, unknown> {
  if (typeof error !== 'object' || error === null) return {}
  const facts: Record<string, unknown> = {}
  if (error instanceof Error) facts['name'] = error.name
  for (const field of ERRNO_FIELDS) {
    const value = (error as Record<string, unknown>)[field]
    if (typeof value === 'string') facts[field] = value
  }
  const cause = (error as { cause?: unknown }).cause
  if (cause !== undefined && depth < DEEPEST_CAUSE) {
    facts['cause'] = {
      message: cause instanceof Error ? cause.message : String(cause),
      details: { ...kindOf(cause), ...machineFacts(cause, depth + 1) },
    }
  }
  return facts
}

/**
 * Retain the distinctions the host already uses, without serializing arbitrary error fields. A
 * host on the app's machine also keeps the errno facts and causes, which describe that machine.
 */
export function remoteFailure(error: unknown, onTheAppsMachine = false): RemoteCallError {
  if (onTheAppsMachine && error instanceof RemoteCallError) return error
  return new RemoteCallError(
    error instanceof Error ? error.message : String(error),
    onTheAppsMachine ? { ...kindOf(error), ...machineFacts(error, 0) } : kindOf(error),
  )
}

/** A refused launch also says whether its runtime can start an unused session afresh. */
export function withRuntimeFacts(error: unknown, runtime: AgentRuntime): RemoteCallError {
  const failure = remoteFailure(error, true)
  return new RemoteCallError(failure.message, {
    ...failure.details,
    canRecreateMissingUnusedSession: runtime.canRecreateMissingUnusedSession,
  })
}

export function localFailure(
  error: unknown,
  provider: Provider,
  onTheAppsMachine = false,
  types: FailureTypes = {},
): unknown {
  if (!(error instanceof RemoteCallError)) return error
  const details = error.details ?? {}
  const told = details['cause'] as
    { message: string; details?: Record<string, unknown> } | undefined
  const cause =
    told === undefined
      ? undefined
      : localFailure(
          new RemoteCallError(told.message, told.details),
          provider,
          onTheAppsMachine,
          types,
        )
  const errno = Object.fromEntries(
    ERRNO_FIELDS.flatMap((field) =>
      typeof details[field] === 'string' ? [[field, details[field]]] : [],
    ),
  )
  const named = onTheAppsMachine ? namedType(types, details['name']) : undefined
  const rebuilt =
    named === undefined
      ? typed(error, details, provider, cause, onTheAppsMachine)
      : new named(error.message, cause === undefined ? undefined : { cause })
  if (rebuilt instanceof Error) {
    Object.assign(rebuilt, errno)
    if (cause !== undefined && rebuilt.cause === undefined) rebuilt.cause = cause
  }
  return rebuilt
}

function namedType(types: FailureTypes, name: unknown) {
  return typeof name === 'string' && Object.hasOwn(types, name) ? types[name] : undefined
}

function typed(
  error: RemoteCallError,
  details: Record<string, unknown>,
  provider: Provider,
  cause: unknown,
  onTheAppsMachine: boolean,
): unknown {
  switch (details['kind']) {
    case 'resume':
      return new ResumeError(details['ref'] as SessionRef, error.message, {
        noSuchSession: details['noSuchSession'] === true,
        cause: cause ?? error,
      })
    case 'answer':
      return new AnswerRefused(details['refusal'] as AnswerRefusal, error.message)
    case 'busy':
      return new TurnInProgress()
    case 'start-refused': {
      const refused = new StartRefused(provider, 'server start', details['said'] as string | null, {
        cause: cause ?? error,
        requiredToolsTimedOut: details['requiredToolsTimedOut'] === true,
        isOurWords: details['isOurWords'] === true,
        byItsConnection: details['byItsConnection'] === true,
      })
      // On the app's machine a refusal reads as the provider's own: what was asked, every line.
      if (onTheAppsMachine) refused.message = error.message
      return refused
    }
    case 'start-failed':
      return new StartFailed(error.message, {
        printed: details['printed'] as string | undefined,
        programEnded: details['programEnded'] === true,
      })
    case 'auth':
      return new AuthUnavailableError(details['provider'] as Provider, error.message)
    default:
      return error
  }
}
