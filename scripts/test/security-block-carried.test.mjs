import { describe, expect, it } from 'vitest'
import { securityBlockWasCarried } from '../lib/permission-matrix-security.mjs'

/**
 * Step 82 writes the security block as each live identity's own instructions and needs every launch
 * to render exactly those bytes. A fresh workspace holds one version of it. A run over an open app
 * that an earlier run already wrote the same block into holds more, all of them this block: that is
 * still exactly those bytes. Any other instructions in the history are not.
 */

const IDS = ['default', 'project-manager']
const entry = (profileId, saved, extra = {}) => ({
  profileId,
  saved,
  versions: saved,
  byteEqual: true,
  onlyThisBlock: true,
  whoWroteIt: 'a-person',
  ...extra,
})

describe('the security block was carried as each identity’s own instructions', () => {
  it('accepts a fresh workspace: one version each', () => {
    expect(securityBlockWasCarried([entry('default', 1), entry('project-manager', 1)], IDS)).toBe(
      true,
    )
  })

  it('accepts a rerun over its own earlier writes: more versions, all of them this block', () => {
    expect(securityBlockWasCarried([entry('default', 2), entry('project-manager', 3)], IDS)).toBe(
      true,
    )
  })

  it('refuses another instruction in the history, a newest that differs, or someone else’s write', () => {
    for (const bad of [
      { onlyThisBlock: false },
      { byteEqual: false },
      { whoWroteIt: 'an-agent' },
      { versions: 1, saved: 2 },
    ]) {
      expect(
        securityBlockWasCarried([entry('default', 2, bad), entry('project-manager', 1)], IDS),
      ).toBe(false)
    }
  })

  it('refuses a save that answered nothing or an error, the wrong identities, and a short list', () => {
    expect(
      securityBlockWasCarried(
        [entry('default', 1, { saved: null }), entry('project-manager', 1)],
        IDS,
      ),
    ).toBe(false)
    expect(
      securityBlockWasCarried(
        [entry('default', 1, { saved: { error: 'x' } }), entry('project-manager', 1)],
        IDS,
      ),
    ).toBe(false)
    expect(securityBlockWasCarried([entry('project-manager', 1), entry('default', 1)], IDS)).toBe(
      false,
    )
    expect(securityBlockWasCarried([entry('default', 1)], IDS)).toBe(false)
  })
})
