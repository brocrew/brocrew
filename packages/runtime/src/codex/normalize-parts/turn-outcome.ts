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
    code === 'organizationSpendLimitExceeded' ||
    code === 'gatewaySpendLimitExceeded'
  )
}

/**
 * What Codex refused the turn over, where the next step is a person's. A program too old for its
 * model has no error code of its own, so the service's sentence says it.
 */
export function codexRefusal(
  code: unknown,
  said = '',
): { refusedOver?: RefusedOver; outdated?: string } {
  if (code === 'modelNotFound') return { refusedOver: 'model' }
  // BroCrew carries its own Codex, so it is BroCrew that has to be newer.
  if (/requires a newer version of Codex/.test(said))
    return { refusedOver: 'version', outdated: 'BroCrew' }
  return code === 'contextWindowExceeded' ? { refusedOver: 'length' } : {}
}

/**
 * A refusal Codex has no code for arrives as the service's whole reply. The person reads the
 * sentence in it, after whatever Codex wrote in front.
 */
export function codexErrorSentence(message: string): string {
  const start = message.indexOf('{')
  if (start < 0) return message
  let reply: unknown
  try {
    reply = JSON.parse(message.slice(start))
  } catch {
    return message
  }
  const said = readString(reply, 'detail') || readString(readField(reply, 'error'), 'message')
  return said.trim() === '' ? message : message.slice(0, start) + said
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
  const message = codexErrorSentence(readString(error, 'message')) || fallback
  // Keep the provider's explanation beside its message.
  const explanation = readString(readField(error, 'misalignment'), 'detailedExplanation').trim()
  return explanation ? `${message} — ${explanation}` : message
}
