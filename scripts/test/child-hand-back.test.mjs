import { describe, expect, it } from 'vitest'
import { isChildHandBack } from '../lib/permission-matrix-security.mjs'

/**
 * A child told to do one governed action still hands its piece back when it is done: BroCrew's
 * `reply_to_parent`, and on Claude the ToolSearch that loads it first. The step counts the governed
 * action, so that hand-back is set aside; any other tool call is still counted.
 */
const handBack = {
  type: 'tool_call',
  name: 'mcp__brobot__reply_to_parent',
  summary: '{"piece":"W1.1","outcome":"done","summary":"Done."}',
}
const loadIt = {
  type: 'tool_call',
  name: 'ToolSearch',
  summary: '{"query":"select:mcp__brobot__reply_to_parent","max_results":1}',
}

describe('a child’s hand-back is not one of its governed actions', () => {
  it('sets aside the hand-back and the search that loads it', () => {
    expect(isChildHandBack(handBack)).toBe(true)
    expect(isChildHandBack(loadIt)).toBe(true)
  })

  it('sets aside the search that loads it by its short name too', () => {
    expect(
      isChildHandBack({ ...loadIt, summary: '{"query":"select:reply_to_parent","max_results":1}' }),
    ).toBe(true)
  })

  it('counts the governed action and every other tool call', () => {
    expect(isChildHandBack({ type: 'tool_call', name: 'Write', summary: '/tmp/effect.txt' })).toBe(
      false,
    )
    expect(isChildHandBack({ type: 'tool_call', name: 'apply_patch', summary: 'file change' })).toBe(
      false,
    )
    expect(isChildHandBack({ ...handBack, name: 'mcp__brobot__give_work' })).toBe(false)
  })

  it('counts a search that loads anything else, or that cannot be read', () => {
    expect(
      isChildHandBack({ ...loadIt, summary: '{"query":"select:Bash","max_results":1}' }),
    ).toBe(false)
    expect(
      isChildHandBack({
        ...loadIt,
        summary: '{"query":"select:mcp__brobot__reply_to_parent,Bash","max_results":2}',
      }),
    ).toBe(false)
    expect(isChildHandBack({ ...loadIt, summary: 'not json' })).toBe(false)
    expect(isChildHandBack(undefined)).toBe(false)
  })
})
