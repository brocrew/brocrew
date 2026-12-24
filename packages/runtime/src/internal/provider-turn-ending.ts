import type { ProviderTurnFailure, RuntimeEvent, TurnLimit } from '../events'

type TurnEvent = Extract<RuntimeEvent, { type: 'turn' }>

/** A provider failure records its error before the terminal turn. */
export function providerTurnEnding(
  outcome: TurnEvent['state'],
  errorMessage: string | undefined,
  limit: TurnLimit | undefined,
  marks: Pick<TurnEvent, 'startedBy' | 'endedCommands'>,
  refused: Pick<
    TurnEvent,
    'loginRefused' | 'billingRefused' | 'onAKey' | 'refusedOver' | 'outdated'
  > & {
    blocked?: TurnEvent['blocked']
  } = {},
  providerFailure?: ProviderTurnFailure,
): readonly RuntimeEvent[] {
  const block = refused.blocked === undefined ? {} : { blocked: refused.blocked }
  if (outcome !== 'failed') return [{ type: 'turn', state: outcome, ...block, ...marks }]
  const terminal: RuntimeEvent = {
    type: 'turn',
    state: 'failed',
    ...block,
    ...(providerFailure === undefined ? {} : { providerFailure }),
    ...(limit === undefined ? {} : { limit }),
    ...(refused.loginRefused === true ? { loginRefused: true } : {}),
    ...(refused.billingRefused === true ? { billingRefused: true } : {}),
    ...((refused.loginRefused === true || refused.billingRefused === true) &&
    refused.onAKey === true
      ? { onAKey: true }
      : {}),
    ...(refused.refusedOver === undefined ? {} : { refusedOver: refused.refusedOver }),
    ...(refused.outdated === undefined ? {} : { outdated: refused.outdated }),
    ...marks,
  }
  const reason = refused.blocked?.reason
  const repeatsBlock =
    refused.blocked !== undefined &&
    (errorMessage === undefined ||
      errorMessage === 'turn failed' ||
      errorMessage === reason ||
      errorMessage === `turn failed: ${reason}`)
  return repeatsBlock
    ? [terminal]
    : [{ type: 'error', message: errorMessage ?? 'turn failed', fatal: false }, terminal]
}
