import { describe, expect, it } from 'vitest'
import { runBackgroundScenarios } from './helpers/background-shape-scenarios'
import { GOLDEN } from './helpers/background-shape-golden'

/**
 * Each Claude background event shape — the level and the ending — is built in one place. These pin
 * the whole ordered output of every frame in each scenario, so building them in one place cannot
 * change a field, its presence or its order.
 */
describe('Claude background events, whole', () => {
  const got = runBackgroundScenarios()
  for (const name of Object.keys(GOLDEN)) {
    it(name, () => {
      expect(got[name]).toEqual(GOLDEN[name])
    })
  }
  it('every scenario is pinned', () => {
    expect(Object.keys(got).sort()).toEqual(Object.keys(GOLDEN).sort())
  })
})
