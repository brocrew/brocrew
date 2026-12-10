import { NextTurnSetting } from './next-turn'
import type { ApprovalMode } from './runtime'

// Claude's delay is OURS, chosen: different timing would be a control that lies half the time.
export class ApprovalModeSwitch extends NextTurnSetting<ApprovalMode> {
  /** Absent resolves to `'ask'` — the same fail-safe direction as {@link isAutoApprove}. */
  constructor(initial: ApprovalMode | undefined) {
    super(initial === 'auto' ? 'auto' : 'ask')
  }

  /** Record what the user asked for. Exact-match opt-in: only `'auto'` turns approvals off. */
  override request(mode: ApprovalMode): void {
    super.request(mode === 'auto' ? 'auto' : 'ask')
  }
}

export type { ApprovalModeState } from './runtime'
