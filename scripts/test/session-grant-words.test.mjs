import { describe, expect, it } from 'vitest'
import { saysSessionGrant } from '../lib/session-grant-words.mjs'

/**
 * Step 82 judges what a card promises against what the provider then does. The conversation grant
 * is the provider's own rule for the ask: the card says it will allow this and what that rule
 * covers, for this conversation, and names the rule when the card carries it.
 */
describe('a card that promises the provider’s rule for this conversation', () => {
  it('reads the sentence with no rule named', () => {
    expect(
      saysSessionGrant('allows this and what the provider’s rule covers for this conversation'),
    ).toBe(true)
  })

  it('reads the sentence that names the rule, as a live Claude card said it', () => {
    expect(
      saysSessionGrant(
        'allows this now and, for this conversation, what the provider’s rule covers: edits in its working folders, without asking; working in /tmp/run/claude-allow_for_session',
      ),
    ).toBe(true)
  })

  it('does not read a one-time grant, a refusal, or a rule beyond this conversation', () => {
    expect(saysSessionGrant('the agent may do this once')).toBe(false)
    expect(saysSessionGrant('the agent is refused this one thing')).toBe(false)
    expect(
      saysSessionGrant('allows this and saves the provider’s rule beyond this conversation'),
    ).toBe(false)
  })
})
