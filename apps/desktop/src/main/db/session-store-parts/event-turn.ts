import type { TranscriptEvent } from '../../../shared/conversation-events'
import type { AppDatabase, AppStatement } from '../connection'
import type { OpenTurnRow } from './session-store-rows'

export function createEventTurnRead(db: AppDatabase, selectLastTurn: AppStatement) {
  const selectToolCallsTurn = db.prepare(
    `SELECT turn_id AS id FROM events INDEXED BY events_ancestry_tool_idx
      WHERE type = 'tool_call' AND session_id = ? AND generation = ?
        AND CASE WHEN json_valid(payload) THEN json_extract(payload, '$.id') END = ?
      ORDER BY ordinal DESC LIMIT 1`,
  )

  const CONTENT_EVENTS = new Set([
    'assistant_message',
    'assistant_delta',
    'tool_call',
    'tool_result',
    'thinking',
    'sub_agent',
    'plan_update',
    'image',
    'file_change',
    'memory_note',
  ])

  return function turnFor(
    sessionId: string,
    event: TranscriptEvent,
    open: OpenTurnRow | undefined,
    generation: number,
  ): string | null {
    if (event.type === 'tool_result') {
      const call = selectToolCallsTurn.get(sessionId, generation, event.id) as
        { id: string | null } | undefined
      if (call !== undefined) return call.id
    }
    if (open) return open.id
    if (!CONTENT_EVENTS.has(event.type)) return null
    const last = selectLastTurn.get(sessionId, generation) as { id: string } | undefined
    return last?.id ?? null
  }
}
