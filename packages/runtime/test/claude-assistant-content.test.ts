import { describe, expect, it } from 'vitest'
import { assistantPieces, isFinalAssistantMessage } from '../src/claude/assistant-content'

describe('the pieces of an assistant message', () => {
  it('runs contiguous text blocks together and closes the run at each tool call', () => {
    expect(
      assistantPieces([
        { type: 'text', text: 'One ' },
        { type: 'text', text: 'two.' },
        { type: 'tool_use', id: 'call_1', name: 'Read', input: { file_path: '/a' } },
        { type: 'thinking', thinking: 'ignored' },
        { type: 'text', text: 'Three.' },
        { type: 'tool_use', id: 'call_2', input: {} },
        { type: 'text', text: '' },
      ]),
    ).toEqual([
      { kind: 'text', text: 'One two.' },
      { kind: 'tool', id: 'call_1', name: 'Read', input: { file_path: '/a' } },
      { kind: 'text', text: 'Three.' },
      { kind: 'tool', id: 'call_2', name: 'tool', input: {} },
    ])
  })

  it('takes a string as one run and skips what is not a block', () => {
    expect(assistantPieces('Done.')).toEqual([{ kind: 'text', text: 'Done.' }])
    expect(assistantPieces('')).toEqual([])
    expect(assistantPieces([null, 'x', { type: 'text', text: 7 }, { type: 'tool_use' }])).toEqual(
      [],
    )
    expect(assistantPieces(undefined)).toEqual([])
  })
})

describe('which assistant messages end a turn with an answer', () => {
  const answer = { stopReason: 'end_turn', error: undefined, aborted: undefined }

  it('is final when it stopped by itself and asks for no tool', () => {
    expect(isFinalAssistantMessage({ ...answer, content: 'Done.' })).toBe(true)
    expect(isFinalAssistantMessage({ ...answer, content: [{ type: 'text', text: 'Done.' }] })).toBe(
      true,
    )
  })

  it.each([
    ['a tool call', { ...answer, content: [{ type: 'tool_use', id: 'c', name: 'Read' }] }],
    ['another stop reason', { ...answer, stopReason: 'tool_use', content: 'x' }],
    ['an error', { ...answer, error: 'rate_limit', content: 'x' }],
    ['an abort', { ...answer, aborted: true, content: 'x' }],
    ['content that is neither text nor blocks', { ...answer, content: undefined }],
  ])('is not final with %s', (_what, message) => {
    expect(isFinalAssistantMessage(message)).toBe(false)
  })
})
