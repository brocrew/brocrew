import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { expect, it } from 'vitest'
import { normalizeMessage } from '../../../packages/runtime/src/claude/normalize'
import { importClaudeTranscript } from '../src/main/providers/claude/import-transcript'

const messages = [
  { stop_reason: 'end_turn', content: 'Plain answer.' },
  {
    stop_reason: 'end_turn',
    content: [
      { type: 'text', text: 'First ' },
      { type: 'text', text: 'second.' },
    ],
  },
  {
    stop_reason: 'tool_use',
    content: [
      { type: 'text', text: 'Looking. ' },
      { type: 'text', text: 'Now.' },
      { type: 'tool_use', id: 'call_1', name: 'Read', input: { file_path: '/fictional/a.txt' } },
      { type: 'text', text: 'Then more.' },
    ],
  },
  {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'Stopped with an error.' }],
    error: 'x',
  },
  { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Cut off.' }] },
] as const

it.each(messages)(
  'a live and an imported assistant message say the same text, tool calls and finality (%#)',
  (shape) => {
    const { content, stop_reason: stopReason } = shape
    const error = 'error' in shape ? shape.error : undefined
    const live = normalizeMessage({
      type: 'assistant',
      message: { role: 'assistant', content, stop_reason: stopReason },
      ...(error === undefined ? {} : { error }),
      parent_tool_use_id: null,
      session_id: 'fictional',
      uuid: 'fictional-uuid',
    } as unknown as SDKMessage)
    const imported = importClaudeTranscript(
      [
        JSON.stringify({
          type: 'assistant',
          message: { role: 'assistant', content, stop_reason: stopReason },
          ...(error === undefined ? {} : { error }),
        }),
      ],
      1000,
    ).entries.map(({ event }) => event)

    const seen = (events: readonly object[]): Record<string, unknown>[] =>
      events.flatMap((event): Record<string, unknown>[] => {
        const row = event as Record<string, unknown>
        if (row['type'] === 'assistant_message')
          return [{ type: row['type'], text: row['text'], phase: row['phase'] }]
        if (row['type'] === 'tool_call')
          return [{ type: row['type'], id: row['id'], name: row['name'] }]
        return []
      })
    expect(seen(imported)).toEqual(seen(live))
    expect(seen(live).length).toBeGreaterThan(0)
  },
)
