import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { TurnLimit } from '../../events'
import type { SessionRef } from '../../session-ref'
import { EXTRA_USAGE_WINDOW, decodeClaudeLimitFrame } from '../limit-frame'
import { readField, readString } from '../../wire-values'

export function claudeSessionRef(
  message: SDKMessage,
  cwd: string,
  rotation: number,
): SessionRef | null {
  if (message.type === 'system' && message.subtype === 'init') {
    return { provider: 'claude', sessionId: message.session_id, cwd: message.cwd || cwd, rotation }
  }
  return null
}

export function claudeConversationReset(message: SDKMessage): { readonly from: string } | null {
  if (message.type !== 'conversation_reset') return null
  return { from: readString(message, 'session_id') }
}

export function refAfterReset(current: SessionRef | null, next: string): SessionRef | null {
  if (current === null) return null
  if (!next || next === current.sessionId) return null
  return { ...current, sessionId: next }
}

export class ClaudeLimitWatch {
  private rejected: TurnLimit | null = null
  private replyHitALimit = false

  observe(message: SDKMessage, frame = decodeClaudeLimitFrame(message)): void {
    if (message.type === 'assistant') {
      if (message.error === 'rate_limit') this.replyHitALimit = true
      return
    }
    if (frame === null) return
    const { status, window, resetsAt, creditsRequired } = frame
    if (status === 'allowed') this.rejected = null
    if (status !== 'rejected' || window === EXTRA_USAGE_WINDOW) return
    this.rejected =
      window === undefined || window === ''
        ? null
        : {
            provider: 'claude',
            window,
            ...(Number.isFinite(resetsAt) ? { resetsAt } : {}),
            ...(creditsRequired ? { creditsRequired: true as const } : {}),
          }
  }

  turnEnded(outcome: 'completed' | 'failed' | 'interrupted', now: number): TurnLimit | undefined {
    const hit = this.replyHitALimit
    this.replyHitALimit = false
    if (!hit || outcome !== 'failed' || this.rejected === null) return undefined
    const { resetsAt } = this.rejected
    if (resetsAt !== undefined && resetsAt <= now) return undefined
    return this.rejected
  }
}

/** Why Claude ended a turn in a conversation that stays too long after it compacted by itself. */
const TOO_LONG: ReadonlySet<unknown> = new Set([
  'prompt_too_long',
  'blocking_limit',
  'rapid_refill_breaker',
])

/** What the main agent's last request was refused over: Claude's own error word, or its length. */
export class ClaudeRefusalWatch {
  private word: string | undefined

  observe(message: SDKMessage): void {
    if (message.type === 'assistant' && message.parent_tool_use_id === null)
      this.word = message.error
    // Its reply is only an invalid request; the result says the conversation no longer fits.
    else if (message.type === 'result' && TOO_LONG.has(message.terminal_reason))
      this.word = 'length'
  }

  turnEnded(outcome: 'completed' | 'failed' | 'interrupted'): string | undefined {
    const { word } = this
    this.word = undefined
    return outcome === 'failed' ? word : undefined
  }
}

const STOPPED: ReadonlySet<string> = new Set(['aborted_streaming', 'aborted_tools'])

export function claudeResultOutcome(
  message: SDKMessage,
  blocked = false,
): { outcome: 'completed' | 'failed' | 'interrupted'; message?: string } | null {
  if (message.type !== 'result') return null
  if (STOPPED.has(readString(message, 'terminal_reason'))) return { outcome: 'interrupted' }
  if (message.subtype === 'success') {
    if (message.is_error !== true) return { outcome: 'completed' }
    const said = readString(message, 'result')
    return said ? { outcome: 'failed', message: `turn failed: ${said}` } : { outcome: 'failed' }
  }
  const errors = readField(message, 'errors')
  const details = [
    readString(message, 'result'),
    ...(Array.isArray(errors)
      ? errors.filter((error): error is string => typeof error === 'string')
      : []),
  ].filter((detail) => detail.trim() !== '')
  if (blocked && details.length === 0) return { outcome: 'failed' }
  const detail = details.join('\n') || message.subtype
  return { outcome: 'failed', message: `turn failed: ${detail}` }
}
