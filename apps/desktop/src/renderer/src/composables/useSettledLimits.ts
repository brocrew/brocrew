import { shallowRef, watch, type ShallowRef } from 'vue'
import type { LimitsDisplayState } from '../lib/limits-display'

/** The limits display as its last read answered: a read in progress moves nothing on screen. */
export function useSettledLimits(
  display: () => LimitsDisplayState | undefined,
): Readonly<ShallowRef<LimitsDisplayState | undefined>> {
  const settled = shallowRef(display())
  watch(display, (next) => {
    if (next?.status !== 'updating' || settled.value === undefined) settled.value = next
  })
  return settled
}
