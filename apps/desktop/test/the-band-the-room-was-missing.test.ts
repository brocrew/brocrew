import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ROSTER_EVERY_MS } from '../src/renderer/src/lib/team-roster'
import { ACTIVITY_READ_EVERY_MS } from '../src/renderer/src/lib/recent-activity'
import { openElsewhere } from '../src/renderer/src/lib/taking-over'
import { RUNNING_STATES } from '../src/shared/runtime-ipc'
import { codeWithoutProse } from './lib/prose-spans'

/**
 * 🔴 **472 · the band the room was missing** — `467` put the roster on the wire and this was the
 * fold that drew it, asserted with no renderer at all.
 *
 * ⚑ **D-016 took the room out** — the project workspace, its band and `project-roster.ts` with
 * them — so every case about the band went with it. ⛔ **Two things it pinned outlived it**, moved
 * rather than deleted: `openElsewhere` is `taking-over.ts`'s, and the cadence is the Team page's
 * (`team-roster.ts`). They are asserted here, where they were first asserted.
 */

describe('§3 · where it is is off `running`', () => {
  /** ⛔ **The vocabulary is closed, and one pair of it — no more — is somewhere else.** */
  it('⚑ exactly one (running, held) pair is open elsewhere, over every `RunningState`', () => {
    // ⚑ **Walked from `RUNNING_STATES` and never from a literal list.** ⛔ That list is deliberately
    // the SOURCE of the type, precisely so a new member must be decided everywhere; a hand-written
    // array here would let a fourth state fall through {@link openElsewhere} unasked.
    const elsewhere: string[] = []
    for (const state of RUNNING_STATES) {
      for (const held of [true, false]) {
        if (openElsewhere(state, held)) elsewhere.push(`${state}${held ? ' · held' : ''}`)
      }
    }
    expect(elsewhere).toEqual(['in-a-window'])
    expect(RUNNING_STATES).toHaveLength(3)
  })
})

it('derives the roster refresh interval from Recent activity', () => {
  expect(ROSTER_EVERY_MS).toBe(ACTIVITY_READ_EVERY_MS)
  const source = readFileSync(
    new URL('../src/renderer/src/lib/team-roster.ts', import.meta.url),
    'utf8',
  )
  const code = codeWithoutProse('team-roster.ts', source)
  expect(code).toMatch(/^export const ROSTER_EVERY_MS = ACTIVITY_READ_EVERY_MS$/m)
})
