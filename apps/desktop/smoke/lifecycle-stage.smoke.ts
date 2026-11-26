import { expect, it } from 'vitest'
import { ROOT, PHASE, note } from './lifecycle-stage-steps'
import { openLifecycleRig } from './lifecycle-stage-rig'
import { phaseA } from './lifecycle-stage-phase-a'
import { phaseB } from './lifecycle-stage-phase-b'

/**
 * 🔴 **402 · the stage's one entry.** The stage is split by what it holds: `lifecycle-stage-steps.ts` (the
 * journal, the bounds and the brief), `lifecycle-stage-rig.ts` (the host, the store and the person),
 * `lifecycle-stage-phase-a.ts` and `lifecycle-stage-phase-b.ts` (what each half performs). The runner starts this
 * file, so the one test lives here.
 */
it('🔴 402 · the agent lifecycle, performed', { timeout: 3_600_000 }, async () => {
  expect(ROOT, 'BROBOT_LIFECYCLE_ROOT — the runner owns the root').not.toBe('')
  expect(['a', 'b']).toContain(PHASE)

  const rig = openLifecycleRig()
  const { host, db } = rig

  try {
    if (PHASE === 'a') await phaseA(rig)
    else await phaseB(rig)
  } catch (error) {
    note('the stage itself', 'FAIL', error instanceof Error ? error.message : String(error))
    throw error
  } finally {
    // ⛔ **Phase `a` never reaches here** — it is killed. That asymmetry is the point of the file.
    rig.stopWatching()
    await host.closeAll()
    db.close()
  }
})
