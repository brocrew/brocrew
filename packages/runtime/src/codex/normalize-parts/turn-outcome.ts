import { isCodexUnauthorized } from '../auth-probe'
import { readField, readString } from '../../wire-values'
import type { TurnStatus } from '../protocol/v2/TurnStatus'

/** A terminal outcome for the session machine, plus the message it reports on a failure. */
interface TurnOutcome {
  outcome: 'completed' | 'failed' | 'interrupted'
  message?: string
}

/**
 * Compile-time exhaustiveness over `TurnStatus`. At runtime it is reached only by a value outside the
 * generated union, which must never be assumed to have succeeded.
 */
function assertStatusExhaustive(status: never): TurnOutcome {
  return {
    outcome: 'failed',
    message: `turn completed with an unrecognized status: ${JSON.stringify(status)}`,
  }
}

/** Codex refused this turn for its usage limit: `TurnError.codexErrorInfo` is `usageLimitExceeded`. */
export function codexTurnHitItsUsageLimit(params: unknown): boolean {
  const turn = readField(params, 'turn')
  return (
    readString(turn, 'status') === 'failed' &&
    readField(readField(turn, 'error'), 'codexErrorInfo') === 'usageLimitExceeded'
  )
}

/**
 * Whether Codex's `error` notification carries `usageLimitExceeded`. Its meaning (plan limit or API
 * key out of quota) depends on the credential, which only the handle knows.
 */
export function codexErrorIsAUsageLimit(params: unknown): boolean {
  return readField(readField(params, 'error'), 'codexErrorInfo') === 'usageLimitExceeded'
}

/** Codex refused the credential: `codexErrorInfo` is `unauthorized`, never `usageLimitExceeded`. */
export function codexTurnFailedOnItsCredential(params: unknown): boolean {
  const turn = readField(params, 'turn')
  return readString(turn, 'status') === 'failed' && isCodexUnauthorized(readField(turn, 'error'))
}

/**
 * The terminal outcome a `turn/completed` reports, fail-closed: only an affirmative terminal status
 * succeeds. `inProgress` on a completed notification contradicts itself and, like an unknown runtime
 * value, reports `failed`.
 */
export function codexTurnOutcome(params: unknown, blocked = false): TurnOutcome {
  const turn = readField(params, 'turn')
  const status = readString(turn, 'status') as TurnStatus
  switch (status) {
    case 'completed':
      return { outcome: 'completed' }
    case 'interrupted':
      return { outcome: 'interrupted' }
    case 'failed': {
      const reason = turnErrorText(readField(turn, 'error'), blocked ? '' : 'unknown')
      return { outcome: 'failed', ...(reason === '' ? {} : { message: `turn failed: ${reason}` }) }
    }
    case 'inProgress':
      return {
        outcome: 'failed',
        message: 'turn/completed reported status `inProgress` — the turn did not report success',
      }
    default:
      return assertStatusExhaustive(status)
  }
}

export function turnErrorText(error: unknown, fallback = 'unknown'): string {
  const message = readString(error, 'message') || fallback
  // Keep the provider's explanation beside its message.
  const explanation = readString(readField(error, 'misalignment'), 'detailedExplanation').trim()
  return explanation ? `${message} — ${explanation}` : message
}
