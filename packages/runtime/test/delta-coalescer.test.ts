import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeltaCoalescer } from '../src/internal/delta-coalescer'
import type { RuntimeEvent } from '../src/index'

/** The shipped coalescer, with fake timers so no window fires on its own. */
function manualCoalescer(): { out: RuntimeEvent[]; dc: DeltaCoalescer } {
  const out: RuntimeEvent[] = []
  return { out, dc: new DeltaCoalescer((e) => out.push(e)) }
}

describe('DeltaCoalescer (007 P2-3)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('coalesces many deltas and flushes them BEFORE the authoritative message, order preserved', () => {
    const { out, dc } = manualCoalescer()
    for (const t of ['a', 'b', 'c']) dc.feed({ type: 'assistant_delta', text: t })
    expect(out).toEqual([]) // buffered, nothing emitted yet
    dc.feed({ type: 'assistant_message', text: 'abc' })
    expect(out).toEqual([
      { type: 'assistant_delta', text: 'abc' }, // one coalesced delta, before the message
      { type: 'assistant_message', text: 'abc' },
    ])
  })

  it('flushes buffered deltas BEFORE a terminal turn event', () => {
    const { out, dc } = manualCoalescer()
    dc.feed({ type: 'assistant_delta', text: 'hel' })
    dc.feed({ type: 'assistant_delta', text: 'lo' })
    dc.feed({ type: 'turn', state: 'completed' })
    expect(out).toEqual([
      { type: 'assistant_delta', text: 'hello' },
      { type: 'turn', state: 'completed' },
    ])
  })

  it('flushes on the size window (maxChars) with no following event', () => {
    const { out, dc } = manualCoalescer()
    dc.feed({ type: 'assistant_delta', text: 'a'.repeat(8191) })
    expect(out).toEqual([]) // one unit short of the limit
    dc.feed({ type: 'assistant_delta', text: 'b' })
    expect(out).toEqual([{ type: 'assistant_delta', text: 'a'.repeat(8191) + 'b' }])
    vi.advanceTimersByTime(60)
    expect(out).toHaveLength(1) // the flush cleared its timer: no second flush
  })

  it('flushes on the time window (windowMs)', () => {
    const { out, dc } = manualCoalescer()
    dc.feed({ type: 'assistant_delta', text: 'x' })
    expect(out).toEqual([]) // buffered, timer pending
    vi.advanceTimersByTime(29)
    expect(out).toEqual([])
    vi.advanceTimersByTime(1)
    expect(out).toEqual([{ type: 'assistant_delta', text: 'x' }])
    vi.advanceTimersByTime(60)
    expect(out).toHaveLength(1)
  })

  it('passes non-delta events through unchanged when nothing is buffered', () => {
    const { out, dc } = manualCoalescer()
    dc.feed({ type: 'status', state: 'working' })
    dc.feed({ type: 'assistant_message', text: 'hi' })
    expect(out).toEqual([
      { type: 'status', state: 'working' },
      { type: 'assistant_message', text: 'hi' },
    ])
  })
})
