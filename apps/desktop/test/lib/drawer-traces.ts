import type { AttentionTraces } from '../../src/renderer/src/lib/drawer'

/**
 * How many traces are visible WITHOUT opening the drawer or moving to another tab.
 *
 * This is the number 079's test is about: *"can an unanswered card ever be off-screen with no
 * visible trace? No."* The drawer being shut, or on the wrong tab, may hide the **list**; it may
 * never hide the **fact**. A shut drawer is only a defensible default because this stays ≥ 1 — and
 * ≥ 2 whenever the host has caught up, which is every steady state.
 *
 * The inline card in the transcript is a third route (hazard 5) and is deliberately NOT counted:
 * it can be scrolled away, and a guarantee that depends on the reader's scroll position is not one.
 */
export function tracesOutsideDrawer(traces: AttentionTraces): number {
  return (traces.badge ? 1 : 0) + (traces.statusPill ? 1 : 0)
}
