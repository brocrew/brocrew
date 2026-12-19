import type { TranscriptEvent } from '../../src/shared/conversation-events'

/**
 * A detachment followed by turn completion and host idle, as a conversation records it: a measured
 * `local_bash` background-work payload, the call that detached it, then the turn's end. A fresh array
 * each time, so no suite shares events with another.
 */
export function detachedTurnOver(): TranscriptEvent[] {
  return [
    { type: 'status', state: 'working' },
    { type: 'user_turn', text: 'watch my Desktop for person.txt' },
    { type: 'tool_call', id: 'toolu_1', name: 'Bash', summary: 'node -e "…"' },
    {
      type: 'background_work',
      running: [
        {
          id: 'b6uoyo82k',
          kind: 'local_bash',
          toolCallId: 'toolu_1',
          description: 'waiting for person.txt to appear on Desktop',
        },
      ],
      source: 'background_tasks_changed',
    } as unknown as TranscriptEvent,
    {
      type: 'tool_result',
      id: 'toolu_1',
      summary: 'Command running in background with ID: b6uoyo82k.',
      ok: true,
      backgrounded: true,
      backgroundId: 'b6uoyo82k',
    } as TranscriptEvent,
    { type: 'turn', state: 'completed' },
    { type: 'status', state: 'idle' },
  ]
}
