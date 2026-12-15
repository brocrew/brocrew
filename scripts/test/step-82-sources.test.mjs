import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { derivedFromSource } from '../lib/step-82-sources.mjs'

/**
 * Step 82 reads facts off the app's own source instead of restating them. A live run once
 * stopped at its first line because one of them had moved: these read the real source, so a move
 * fails here, not an hour into a live run.
 */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('what step 82 reads off the app source', () => {
  const sources = derivedFromSource(REPO_ROOT)

  it('finds the two providers the matrix prices, in the registry’s order', () => {
    expect(sources.providers).toEqual(['claude', 'codex'])
  })

  it('finds the sentence a card with no describable grant says', () => {
    expect(sources.cannotDescribeGrant).toBe('Approval scope unavailable. You can decline.')
  })

  it('finds the result Codex gets for a declined agent tool, with the tool named in it', () => {
    expect(sources.declinedAgentToolOutput('interrupt_agent')).toBe(
      'the person using this app declined the interrupt_agent call, so nothing was done',
    )
  })

  it('finds the file each provider’s launch publishes its bundle to', () => {
    expect(sources.bundleLeaf).toEqual({
      claude: 'brobot-instructions.md',
      codex: 'AGENTS.override.md',
    })
  })

  it('says which fact it could not find, and where it looked', () => {
    expect(() => derivedFromSource(join(REPO_ROOT, 'scripts'))).toThrow(/could not be derived/)
  })
})
