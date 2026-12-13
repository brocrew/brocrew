import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { expect } from 'vitest'

/** ⚑ Every `message_queued` has exactly one `message_unqueued` — the pairing, asked of the ledger. */
export function everyHoldEndedOnce(events: readonly TranscriptEvent[]): Map<string, string[]> {
  const endings = new Map<string, string[]>()
  for (const event of events) {
    if (event.type === 'message_queued' && event.messageId !== undefined) {
      endings.set(event.messageId, endings.get(event.messageId) ?? [])
    }
  }
  for (const event of events) {
    if (event.type !== 'message_unqueued') continue
    if (event.messageId === undefined) throw new Error('an ending that names no message')
    const seen = endings.get(event.messageId)
    if (seen === undefined)
      throw new Error(`an ending for a message never held: ${event.messageId}`)
    seen.push(event.reason)
  }
  for (const [id, reasons] of endings) {
    expect(reasons, `message ${id} must end exactly once`).toHaveLength(1)
  }
  return endings
}
