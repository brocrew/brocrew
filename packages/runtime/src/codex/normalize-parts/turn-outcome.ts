import { isCodexUnauthorized } from '../auth-probe'
import type { RefusedOver } from '../../events'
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

export function isCodexUsageLimitCode(code: unknown): boolean {
  return (
    code === 'usageLimitExceeded' ||
    code === 'apiKeySpendLimitExceeded' ||
    code === 'projectSpendLimitExceeded' ||
    code === 'organizationSpendLimitExceeded'
  )
}

/** What Codex refused the turn over, by its error code, where the next step is a person's. */
export function codexRefusedOver(code: unknown): RefusedOver | undefined {
  if (code === 'modelNotFound') return 'model'
  return code === 'contextWindowExceeded' ? 'length' : undefined
}

export function codexTurnHitItsUsageLimit(params: unknown): boolean {
  const turn = readField(params, 'turn')
  return readString(turn, 'status') === 'failed' && codexErrorIsAUsageLimit(turn)
}

/** Whether this error carries a plan limit or an API billing refusal depends on the credential. */
export function codexErrorIsAUsageLimit(params: unknown): boolean {
  return isCodexUsageLimitCode(readField(readField(params, 'error'), 'codexErrorInfo'))
}

/** Codex refused the credential. */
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
