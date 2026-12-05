import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RefusedLoginSaid, SessionMachine } from '../internal/session-machine'
import type { ProviderBlock } from '../provider-block'
import { ClaudeBillingWatch, claudeBlock, claudeResultOutcome } from './normalize'

/** The main agent's own request refused for the usage limit or the bill. */
function isRefusedReply(message: SDKMessage): boolean {
  return (
    message.type === 'assistant' &&
    message.parent_tool_use_id === null &&
    (message.error === 'rate_limit' || message.error === 'billing_error')
  )
}

/** What a turn's frames say about its ending: a block, or an account that cannot pay. */
export class ClaudeEndingWatch {
  private readonly billing = new ClaudeBillingWatch()
  private blocked: { turn: number | null; block: ProviderBlock } | null = null

  /** Called before the frame's events: a loop of the CLI's own that is refused opens its turn here. */
  observe(message: SDKMessage, machine: SessionMachine): void {
    this.billing.observe(message)
    const blocks = message.type === 'system' && message.subtype === 'model_refusal_no_fallback'
    if (machine.openTurnId === null && (blocks || isRefusedReply(message)))
      machine.noteProviderWork()
    if (blocks) this.blocked = { turn: machine.openTurnId, block: claudeBlock(message) }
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
    if (openTurn === null || (consumed && this.blocked?.turn !== openTurn)) this.blocked = null
  }

  private blockOf(openTurn: number | null): ProviderBlock | undefined {
    return this.blocked?.turn === openTurn ? this.blocked?.block : undefined
  }
}
