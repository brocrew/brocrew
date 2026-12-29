import { describe, expect, it } from 'vitest'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import {
  installCutFixture,
  aTurnRunsIn,
  starts,
  SOON,
  now,
  stateOf,
  continuations,
  waitFor,
  settle,
} from './helpers/a-cut-turn-fixture'
import type { Stops } from './helpers/cut-account-cases'

/** No account read is not evidence that work may continue on whichever login is there. */
describe('a crash without a known account', () => {
  installCutFixture()

  const cases: readonly [string, Stops][] = [
    ['Claude with no account info', { provider: 'claude', account: 'none' }],
    ['Claude on an unnamed key', { provider: 'claude', account: 'none', tag: 'fictional-key' }],
    ['Claude whose account read failed', { provider: 'claude', account: 'broken' }],
    ['Claude whose account read never answered', { provider: 'claude', account: 'never' }],
    ['Codex with no named login', { provider: 'codex' }],
    ['Codex on a key', { provider: 'codex', savedKeyRevision: 123 }],
  ]

  it.each(cases)('%s still waits', async (_description, stops) => {
    const id = await aTurnRunsIn(stops)
    expect(turnsTheAppCutIn(now.db).read().lives[id]).toBeUndefined()
    starts(SOON, stops)
    await waitFor(() => typeof stateOf(id) === 'object', 'the cut to end')
    await settle()
    expect(stateOf(id)).toEqual({ ended: 'account-not-known' })
    expect(continuations(id)).toEqual([])
  })
})
