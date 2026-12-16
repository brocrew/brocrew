import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { expect, it } from 'vitest'
import { normalizeMessage } from '../src/claude/normalize'

// Fixtures only exercise the fields the normalizer reads.
const sdk = (message: Record<string, unknown>): SDKMessage => message as unknown as SDKMessage

it('a version-control change says what was done to which branch, whatever its name holds', () => {
  const said = (extra: Record<string, unknown>) =>
    normalizeMessage(
      sdk({ type: 'system', subtype: 'vcs_state_changed', session_id: 's', ...extra }),
    )[0]
  expect(said({ kind: 'merge', branch: 'main' })).toMatchObject({
    type: 'unknown',
    category: 'lifecycle',
    label: expect.stringContaining('vcs_state_changed (merged into main)'),
  })
  expect(said({ kind: 'commit', branch: 'fiction-\u{1F600}' })).toMatchObject({
    label: expect.stringContaining('vcs_state_changed (committed on fiction-\u{1F600})'),
  })
  expect(said({ kind: 'stash' })).toMatchObject({
    label: expect.stringContaining('vcs_state_changed (stash)'),
  })
  expect(said({})).toMatchObject({ label: expect.stringContaining('vcs_state_changed') })
})
