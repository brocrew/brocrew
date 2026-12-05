import { isRecord, readField, readString } from '../wire-values'
import type { CodexTurn } from './runtime-parts/turn-state'
import { providerBlock, type ProviderBlock } from '../provider-block'
import { turnErrorText } from './normalize'
import { providerDescriptor } from '@brobot2/shared'
import { isCodexUnauthorized } from './auth-probe'

export function noteProviderBlock(method: string, params: unknown, turn: CodexTurn | null): void {
  if (turn === null || turn.providerTurnId !== readString(params, 'turnId')) return
  if (method === 'turn/moderationMetadata' && moderationBlocked(params)) turn.blockedReason ??= ''
  if (method === 'error' && errorBlocked(readField(params, 'error'))) {
    if (readField(params, 'willRetry') === true) delete turn.blockedReason
    else
      turn.blockedReason = turnErrorText(readField(params, 'error'), readString(params, 'message'))
  }
}

export function blockedTurn(
  turn: CodexTurn | null,
  error: unknown,
): { blocked: ProviderBlock } | undefined {
  const reason = turn?.blockedReason ?? (errorBlocked(error) ? '' : undefined)
  const code = readField(error, 'codexErrorInfo')
  const terminalIsBlock =
    errorBlocked(error) ||
    ((code === undefined || code === null || code === 'other') && !isCodexUnauthorized(error))
  return reason === undefined
    ? undefined
    : {
        blocked: providerBlock(
          providerDescriptor('codex').displayName,
          (terminalIsBlock ? turnErrorText(error, '') : '') || reason,
        ),
      }
}

/** Read the provider's output decisions, never category flags or trusted-access eligibility. */
function moderationBlocked(params: unknown): boolean {
  const metadata = readField(params, 'metadata')
  return ['prompt', 'generation', 'tool_call', 'tool_response'].some((stage) => {
    const checks = readField(metadata, stage)
    return (
      isRecord(checks) &&
      Object.values(checks).some((check) => {
        const outputs = readField(check, 'outputs')
        return (
          Array.isArray(outputs) &&
          outputs.some((output) => readField(output, 'is_blocked') === true)
        )
      })
    )
  })
}

function errorBlocked(error: unknown): boolean {
  const code = readField(error, 'codexErrorInfo')
  return code === 'cyberPolicy' || code === 'misalignmentPolicyViolation'
}
