import { describe, expect, it } from 'vitest'
import { briefReceivedAsGiven } from '../lib/permission-matrix-security.mjs'

/**
 * Step 82 holds a child's first turn to the brief its controller gave, word for word. The app records
 * beside the words which parts of the prompt that turn carried (`promptUpdates`) and the copy it
 * handed the provider (`sent`, and on Codex the `lead` in front of it); that is the app's own
 * bookkeeping, not part of the brief. Every other field is still the brief's own.
 */
const expected = {
  type: 'user_turn',
  text: 'Do exactly one thing.',
  attribution: 'app_authored',
  relayedFrom: 'sess_a',
  relayedFromProfile: 'default',
  piece: 'work_1',
  label: 'W1.1',
}

describe('a child received the brief its controller gave', () => {
  it('accepts the brief as given', () => {
    expect(briefReceivedAsGiven({ ...expected }, expected)).toBe(true)
  })

  it('accepts the app’s own record of the prompt parts that turn carried', () => {
    expect(
      briefReceivedAsGiven(
        { ...expected, promptUpdates: { rules: '5', 'memory:claude:': 'seen' } },
        expected,
      ),
    ).toBe(true)
  })

  it('accepts the app’s own record of the copy it handed the provider', () => {
    expect(
      briefReceivedAsGiven(
        {
          ...expected,
          promptUpdates: { rules: '5' },
          sent: 'Composed by BroCrew for this conversation:\n\nDo exactly one thing.',
          lead: { is: 'whole', chars: 4161 },
        },
        expected,
      ),
    ).toBe(true)
  })

  it('refuses a changed word, a changed sender or piece, and a missing turn', () => {
    expect(briefReceivedAsGiven({ ...expected, text: 'Do exactly one thing. ' }, expected)).toBe(
      false,
    )
    expect(briefReceivedAsGiven({ ...expected, relayedFrom: 'sess_b' }, expected)).toBe(false)
    expect(briefReceivedAsGiven({ ...expected, piece: 'work_2' }, expected)).toBe(false)
    expect(briefReceivedAsGiven(undefined, expected)).toBe(false)
  })

  it('refuses any other added field, and a field taken away', () => {
    expect(briefReceivedAsGiven({ ...expected, extra: 'x' }, expected)).toBe(false)
    const without = Object.fromEntries(
      Object.entries(expected).filter(([field]) => field !== 'label'),
    )
    expect(briefReceivedAsGiven(without, expected)).toBe(false)
  })
})
