import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The turn block's facts are read by the worker-backed WorkReads owner. The host holds one binding
 * to it, `prepareTurnBlock`, which both Send paths call; a second host method that only forwarded
 * to the first (or the owner) is not kept.
 */
const here = dirname(fileURLToPath(import.meta.url))
const host = readFileSync(join(here, '../src/main/runtime/runtime-host.ts'), 'utf8')

describe('the turn block has one host binding', () => {
  it('the host keeps `prepareTurnBlock` and no forwarding step behind it', () => {
    expect(host).not.toContain('factsForTheTurnBlock')
    expect(host.match(/private (?:async )?prepareTurnBlock\(/g)).toHaveLength(1)
    expect(host).toContain(
      'this.workReads.prepareTurnBlock(session.id, currentPiece, this.windowReads)',
    )
  })

  it('both Send paths are handed that one binding', () => {
    expect(
      host.match(
        /prepareTurnBlock: \(session, piece\) => this\.prepareTurnBlock\(session, piece\)/g,
      ),
    ).toHaveLength(2)
  })
})
