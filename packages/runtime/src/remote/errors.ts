import { RemoteCallError } from '@brobot2/shared/remote-link'
import { AnswerRefused, type AnswerRefusal } from '../answer-refused'
import { AuthUnavailableError } from '../internal/auth'
import { ResumeError, StartFailed, StartRefused } from '../runtime'
import { TurnInProgress } from '../turn-in-progress'
import type { Provider } from '@brobot2/shared'
import type { SessionRef } from '../session-ref'

/** The client lost delivery while the session may still be running on its server. */
export class RemoteSessionDisconnected extends Error {
  constructor(cause: Error) {
    super(cause.message, { cause })
    this.name = 'RemoteSessionDisconnected'
  }
}

/** Retain the distinctions the host already uses, without serializing arbitrary error fields. */
export function remoteFailure(error: unknown): RemoteCallError {
  const details: Record<string, unknown> = {}
  if (error instanceof ResumeError)
    Object.assign(details, { kind: 'resume', ref: error.ref, noSuchSession: error.noSuchSession })
  else if (error instanceof AnswerRefused)
    Object.assign(details, { kind: 'answer', refusal: error.refusal })
  else if (error instanceof TurnInProgress) details['kind'] = 'busy'
  else if (error instanceof StartRefused)
    Object.assign(details, {
      kind: 'start-refused',
      said: error.said,
      requiredToolsTimedOut: error.requiredToolsTimedOut,
    })
  else if (error instanceof StartFailed) details['kind'] = 'start-failed'
  else if (error instanceof AuthUnavailableError)
    Object.assign(details, { kind: 'auth', provider: error.provider })
  return new RemoteCallError(error instanceof Error ? error.message : String(error), details)
}

export function localFailure(error: unknown, provider: Provider): unknown {
  if (!(error instanceof RemoteCallError)) return error
  const details = error.details ?? {}
  switch (details['kind']) {
    case 'resume':
      return new ResumeError(details['ref'] as SessionRef, error.message, {
        noSuchSession: details['noSuchSession'] === true,
        cause: error,
      })
    case 'answer':
      return new AnswerRefused(details['refusal'] as AnswerRefusal, error.message)
    case 'busy':
      return new TurnInProgress()
    case 'start-refused':
      return new StartRefused(provider, 'server start', details['said'] as string | null, {
        cause: error,
        requiredToolsTimedOut: details['requiredToolsTimedOut'] === true,
      })
    case 'start-failed':
      return new StartFailed(error.message)
    case 'auth':
      return new AuthUnavailableError(details['provider'] as Provider, error.message)
    default:
      return error
  }
}
