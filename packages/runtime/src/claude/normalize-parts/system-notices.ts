import { providerBlock } from '../../provider-block'
import { providerDescriptor } from '@brobot2/shared'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { assistantErrorWords } from '../assistant-error'
import { truncateToolSummary as truncate } from '../tool-summary'
import { readField, readNumber, readString } from '../../wire-values'

export function informationalLevel(message: Extract<SDKMessage, { type: 'system' }>): string {
  const level = (message as unknown as { level?: unknown }).level
  return typeof level === 'string' ? level : ''
}

export function informationalWarning(message: Extract<SDKMessage, { type: 'system' }>): string {
  const content = (message as unknown as { content?: unknown }).content
  const words = typeof content === 'string' ? content.replace(/\s+/g, ' ').trim() : ''
  return words
    ? `claude warned: ${truncate(words)}`
    : 'claude raised a warning without saying what it was'
}

const A_REPOSITORY_CHANGE: ReadonlyMap<string, { readonly did: string; readonly to: string }> =
  new Map([
    ['commit', { did: 'committed', to: ' on ' }],
    ['push', { did: 'pushed', to: ' ' }],
    ['merge', { did: 'merged', to: ' into ' }],
    ['rebase', { did: 'rebased', to: ' ' }],
  ])

export function aRepositoryChange(message: Extract<SDKMessage, { type: 'system' }>): string {
  const kind = readString(message, 'kind').replace(/\s+/g, ' ').trim()
  if (!kind) return 'vcs_state_changed'
  const branch = readString(message, 'branch').replace(/\s+/g, ' ').trim()
  const { did, to } = A_REPOSITORY_CHANGE.get(kind) ?? { did: truncate(kind), to: ' on ' }
  return `vcs_state_changed (${did}${branch ? `${to}${truncate(branch)}` : ''})`
}

export function apiRetryMessage(message: Extract<SDKMessage, { type: 'system' }>): string {
  const m = message as unknown as {
    attempt?: number
    max_retries?: number
    retry_delay_ms?: number
    error_status?: number | null
    error?: string
  }
  const parts = [
    typeof m.attempt === 'number' && typeof m.max_retries === 'number'
      ? `attempt ${m.attempt}/${m.max_retries}`
      : '',
    typeof m.retry_delay_ms === 'number'
      ? `retrying in ${Math.round(m.retry_delay_ms / 100) / 10}s`
      : '',
    typeof m.error_status === 'number' ? `HTTP ${m.error_status}` : '',
  ].filter(Boolean)
  const why = typeof m.error === 'string' ? assistantErrorWords(m.error) : 'claude hit an API error'
  return `${why}; retrying${parts.length ? ` (${parts.join(', ')})` : ''}`
}

/**
 * A request tried again: Claude Code writes null for its status where there was no connection, or
 * one was lost, and names an overloaded service.
 */
export function claudeUnanswered(message: Extract<SDKMessage, { type: 'system' }>) {
  const overloaded = readField(message, 'error') === 'overloaded'
  const status = readField(message, 'error_status')
  const failed = !overloaded && typeof status === 'number' && status >= 500
  if (!overloaded && !failed && status !== null) return {}
  return {
    unanswered: {
      attempt: readNumber(message, 'attempt'),
      of: readNumber(message, 'max_retries'),
      ...(overloaded && { overloaded }),
      ...(failed && { failed }),
    },
  }
}

function refusalDetail(message: Extract<SDKMessage, { type: 'system' }>): string {
  return readString(message, 'api_refusal_explanation') || readString(message, 'content')
}

export function claudeBlock(message: Extract<SDKMessage, { type: 'system' }>) {
  return providerBlock(
    providerDescriptor('claude').displayName,
    refusalDetail(message) || readString(message, 'api_refusal_category'),
  )
}

export function refusalNotice(message: Extract<SDKMessage, { type: 'system' }>): string {
  const category = readString(message, 'api_refusal_category')
  const detail = refusalDetail(message)
  const head =
    `claude declined to answer${category ? ` (${category})` : ''}` +
    ` — no fallback model was tried, so this turn produced nothing`
  return detail ? `${head}: ${truncate(detail)}` : `${head}.`
}
