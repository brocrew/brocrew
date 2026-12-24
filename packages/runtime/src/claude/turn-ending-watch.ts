import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ProviderTurnFailure, RuntimeEvent } from '../events'
import type { RefusedLoginSaid, SessionMachine } from '../internal/session-machine'
import type { ProviderBlock } from '../provider-block'
import { ClaudeRefusalWatch, claudeBlock, claudeResultOutcome } from './normalize'
import { needsNewerClaudeCode } from './refusal-presentation'

/** The refusals of the main agent's own request that end its turn. */
const REFUSED = new Set<unknown>(['rate_limit', 'billing_error', 'model_not_found'])

function isRefusedReply(message: SDKMessage): boolean {
  return (
    message.type === 'assistant' &&
    message.parent_tool_use_id === null &&
    REFUSED.has(message.error)
  )
}

/** What a turn's frames say about its ending: a block, an account that cannot pay, or a refused model. */
export class ClaudeEndingWatch {
  private readonly refusals = new ClaudeRefusalWatch()
  private blocked: { turn: number | null; block: ProviderBlock } | null = null
  /** The model this Claude Code is too old for, when the main agent's last reply said so. */
  private tooNewFor: string | undefined

  /** Called before the frame's events: a loop of the CLI's own that is refused opens its turn here. */
  observe(message: SDKMessage, machine: SessionMachine): void {
    this.refusals.observe(message)
    if (message.type === 'assistant' && message.parent_tool_use_id === null)
      this.tooNewFor = undefined
    const blocks = message.type === 'system' && message.subtype === 'model_refusal_no_fallback'
    if (machine.openTurnId === null && (blocks || isRefusedReply(message)))
      machine.noteProviderWork()
    if (blocks) this.blocked = { turn: machine.openTurnId, block: claudeBlock(message) }
  }

  /** Called for each event of a frame: the notice says which model needs a newer program. */
  noted(message: SDKMessage, event: RuntimeEvent): void {
    if (message.type !== 'assistant' || message.parent_tool_use_id !== null) return
    if (event.type === 'error' && event.refusal?.is === 'model-needs-a-newer-cli')
      this.tooNewFor = event.refusal.model
  }

  /** The reason whoever gave the work hears, where this app has its own words for it. */
  whyItFailed(outcome: 'completed' | 'failed' | 'interrupted'): ProviderTurnFailure | undefined {
    if (outcome !== 'failed' || this.tooNewFor === undefined) return undefined
    return { message: needsNewerClaudeCode(this.tooNewFor) }
  }

  outcomeOf(message: SDKMessage, openTurn: number | null) {
    return claudeResultOutcome(message, this.blockOf(openTurn) !== undefined)
  }

  said(
    outcome: 'completed' | 'failed' | 'interrupted',
    openTurn: number | null,
    onAKey: boolean,
  ): RefusedLoginSaid {
    const refused = this.refusals.turnEnded(outcome)
    const blocked = outcome === 'failed' ? this.blockOf(openTurn) : undefined
    const tooOld = this.whyItFailed(outcome) !== undefined
    this.tooNewFor = undefined
    return {
      ...(blocked === undefined ? {} : { blocked }),
      ...(refused === 'billing_error'
        ? { billingRefused: true, ...(onAKey ? { onAKey: true } : {}) }
        : {}),
      ...(refused === 'model_not_found' ? { refusedOver: 'model' } : {}),
      ...(refused === 'length' ? { refusedOver: refused } : {}),
      ...(tooOld ? { refusedOver: 'version', outdated: 'Claude Code' } : {}),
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
