import { expect, it } from 'vitest'
import { importClaudeTranscript } from '../src/main/providers/claude/import-transcript'

it('keeps the typed prompt when the Claude record includes an image', () => {
  const prompt = 'What colour is the square?'
  const content = [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } },
    { type: 'text', text: prompt },
  ]
  const { entries } = importClaudeTranscript(
    [
      JSON.stringify({ type: 'user', message: { role: 'user', content } }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Blue.' }] },
      }),
    ],
    1000,
  )

  expect(entries.map(({ event }) => event)).toEqual([
    {
      type: 'user_turn',
      text: expect.stringContaining(prompt),
      attribution: 'provider_transcript',
    },
    { type: 'assistant_message', text: 'Blue.' },
  ])
})
