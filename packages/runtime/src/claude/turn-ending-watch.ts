import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RefusedLoginSaid } from '../internal/session-machine'
import type { ProviderBlock } from '../provider-block'
import { ClaudeBillingWatch, claudeBlock, claudeResultOutcome } from './normalize'

/** What a turn's frames say about its ending: a block, or an account that cannot pay. */
export class ClaudeEndingWatch {
  private readonly billing = new ClaudeBillingWatch()
  private blocked: { turn: number | null; block: ProviderBlock } | null = null

  observe(message: SDKMessage, openTurn: number | null): void {
    this.billing.observe(message)
    if (message.type === 'system' && message.subtype === 'model_refusal_no_fallback')
      this.blocked = { turn: openTurn, block: claudeBlock(message) }
  }

  outcomeOf(message: SDKMessage, openTurn: number | null) {
    return claudeResultOutcome(message, this.blockOf(openTurn) !== undefined)
  }

  said(
    outcome: 'completed' | 'failed' | 'interrupted',
    openTurn: number | null,
    onAKey: boolean,
  ): RefusedLoginSaid {
    const billingRefused = this.billing.turnEnded(outcome)
    const blocked = outcome === 'failed' ? this.blockOf(openTurn) : undefined
    return {
      ...(blocked === undefined ? {} : { blocked }),
      ...(billingRefused ? { billingRefused: true, ...(onAKey ? { onAKey: true } : {}) } : {}),
    }
  }

  /** A result that was not the open turn's leaves that turn's block in place. */
  settled(consumed: boolean, openTurn: number | null): void {
    if (consumed && (this.blocked?.turn === null || this.blocked?.turn !== openTurn))
      this.blocked = null
  }

  private blockOf(openTurn: number | null): ProviderBlock | undefined {
    return this.blocked?.turn === openTurn ? this.blocked?.block : undefined
  }
}
