import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { importCodexRollout } from '../src/main/providers/codex/import-transcript'

const here = dirname(fileURLToPath(import.meta.url))
const ROLLOUT_FIXTURE = join(here, 'fixtures/codex-rollout.jsonl')
const AT = 1_700_000_000_000

const lines = (path: string): string[] => readFileSync(path, 'utf8').split('\n')

describe('the Codex rollout parser', () => {
  it('reads a rollout into the same events the live stream produces', () => {
    const { entries, unreadable } = importCodexRollout(lines(ROLLOUT_FIXTURE), AT)
    expect(unreadable, 'the non-JSON line is reported, not hidden').toBe(1)
    expect(entries.map((e) => e.event.type)).toEqual([
      'user_turn',
      'thinking',
      'tool_call',
      'tool_result',
      'assistant_message',
    ])
  })

  it('unwraps the shapes Codex actually writes, rather than showing their JSON', () => {
    const { entries } = importCodexRollout(lines(ROLLOUT_FIXTURE), AT)
    const call = entries.find((e) => e.event.type === 'tool_call')?.event
    // `arguments` is a JSON STRING containing a command ARRAY — a row showing the raw JSON would
    // be technically true and unreadable.
    expect(call).toMatchObject({ name: 'shell', summary: 'bash -lc wc -l notes.txt' })
    const result = entries.find((e) => e.event.type === 'tool_result')?.event
    // `output` is itself a JSON string wrapping `{output}`.
    expect(result).toMatchObject({ id: 'call_ABC123', summary: '      12 notes.txt', ok: true })
  })

  it('reasoning with no readable words is redacted, not empty', () => {
    // 027's rule: "it thought and we cannot show you what" is a different fact from "it did not
    // think". `content` is null and `encrypted_content` is opaque by design.
    const { entries } = importCodexRollout(
      [
        '{"type":"response_item","timestamp":"2026-04-22T15:00:00Z","payload":{"type":"reasoning","summary":[],"content":null}}',
      ],
      AT,
    )
    expect(entries[0]?.event).toMatchObject({ type: 'thinking', phase: 'complete', redacted: true })
  })

  it('carries the provider’s own times, and falls back only when a file names none', () => {
    const { entries } = importCodexRollout(lines(ROLLOUT_FIXTURE), AT)
    expect(entries[0]?.at).toBe(Date.parse('2026-04-22T15:48:57.000Z'))
    const timeless = importCodexRollout(
      [
        '{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"hi"}]}}',
      ],
      AT,
    )
    expect(timeless.entries[0]?.at).toBe(AT)
  })

  it('keeps a freeform Codex tool call and its result beside the reply', () => {
    const records = [
      {
        type: 'custom_tool_call',
        call_id: 'call_example',
        name: 'apply_patch',
        input: 'Example note',
      },
      { type: 'custom_tool_call_output', call_id: 'call_example', output: 'Example recorded' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Done.' }],
      },
    ]
    const { entries, unreadable } = importCodexRollout(
      records.map((payload) => JSON.stringify({ type: 'response_item', payload })),
      AT,
    )

    expect(unreadable).toBe(0)
    expect(entries.map(({ event }) => event)).toEqual([
      expect.objectContaining({ type: 'tool_call', id: 'call_example', name: 'apply_patch' }),
      expect.objectContaining({ type: 'tool_result', id: 'call_example' }),
      { type: 'assistant_message', text: 'Done.' },
    ])
  })

  it('reads a freeform call that answers with content items as their text', () => {
    const records = [
      { type: 'custom_tool_call', call_id: 'call_exec', name: 'exec', input: 'print(1)' },
      {
        type: 'custom_tool_call_output',
        call_id: 'call_exec',
        output: [
          { type: 'input_text', text: 'Script completed' },
          { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
        ],
      },
    ]
    const { entries } = importCodexRollout(
      records.map((payload) => JSON.stringify({ type: 'response_item', payload })),
      AT,
    )

    expect(entries.map(({ event }) => event)).toEqual([
      expect.objectContaining({ type: 'tool_call', id: 'call_exec', name: 'exec' }),
      expect.objectContaining({
        type: 'tool_result',
        id: 'call_exec',
        summary: 'Script completed',
      }),
    ])
  })
})
