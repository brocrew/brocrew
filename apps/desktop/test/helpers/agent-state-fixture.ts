import {
  BEINGS,
  DOINGS,
  NEEDINGS,
  type AgentFacets,
  type SessionFacetInput,
} from '../../src/renderer/src/lib/agent-state'
import { CONVERSATION_WAITS } from './conversation-waits'

/**
 * The facet sweep and the base session input the `agent-state` test files share,
 * split from `agent-state.test.ts` (1,523 lines).
 */
/**
 * The axes of every sweep in this file: each facet of `AgentFacets` with its absent case. The
 * `satisfies` makes a facet added to `AgentFacets` a compile error until it is listed here.
 */
export const FACET_AXES = {
  doing: [...DOINGS, undefined],
  being: [...BEINGS, undefined],
  needing: [...NEEDINGS, undefined],
  disconnected: [true, undefined],
  detached: [true, undefined],
  scheduled: [true, undefined],
  waiting: [...CONVERSATION_WAITS, undefined],
  // ⚑ **D-006 · the SEVENTH**, one value per standing it can raise and its absence.
  work: [{ state: 'stalled' }, { state: 'answered', outcome: 'done' }, undefined],
  // ⚑ **F036 · the EIGHTH**, an asker and its absence.
  owes: [['Ada (the owner of W1.2 · The pages)'], undefined],
} as const satisfies { [K in keyof AgentFacets]-?: readonly (AgentFacets[K] | undefined)[] }

/** Every DOING × BEING × NEEDING × DETACHED × SCHEDULED × WAITING × WORK × OWES × DISCONNECTED, absent cases included. */
export const ALL: AgentFacets[] = []
for (const doing of FACET_AXES.doing) {
  for (const being of FACET_AXES.being) {
    for (const needing of FACET_AXES.needing) {
      // ⛔ **The fourth facet doubles the sweep** (250). Every property in this file is checked over
      // `ALL`, so leaving `detached` out would have left the new state uncovered by all of them
      // while every test name went on saying "every one of the … states" — which is the boast the
      // 089 note above is about, arrived at from the other direction.
      //
      // 🔴 **And the FIFTH doubles it again** (258) — added because the row that deletes the fifth
      // facet's clause from {@link accessibleName} SURVIVED the whole suite: the sweep had four
      // axes, so the screen-reader sentence for a scheduled conversation was asserted by nothing at
      // all. Found by replaying 258's own mutation table.
      //
      // ⚠️ **And the SIXTH quadruples it** (636, landed by `645`) — added because the same thing
      // happened a third time and this time NOTHING found it: no mutation row, no sweep, no floor.
      // ⚑ It is read off the registry above rather than written here, which is the difference
      // between this line and the two above it.
      for (const detached of FACET_AXES.detached)
        for (const scheduled of FACET_AXES.scheduled)
          for (const waiting of FACET_AXES.waiting)
            for (const work of FACET_AXES.work)
              for (const owes of FACET_AXES.owes)
                for (const disconnected of FACET_AXES.disconnected) {
                  ALL.push({
                    ...(disconnected ? { disconnected } : {}),
                    ...(doing ? { doing } : {}),
                    ...(being ? { being } : {}),
                    ...(needing ? { needing } : {}),
                    ...(detached ? { detached } : {}),
                    ...(scheduled ? { scheduled } : {}),
                    ...(waiting ? { waiting } : {}),
                    ...(work ? { work } : {}),
                    ...(owes ? { owes } : {}),
                  })
                }
    }
  }
}

export const base: SessionFacetInput = {
  phase: 'open',
  status: 'working',
  activity: null,
  streaming: false,
  liveness: 'live',
}
