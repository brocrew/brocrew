import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'
import { openStepSays, type OpenStepSays } from '../lib/open-steps'
import type { TranscriptItem } from '../lib/transcript'

const OPEN_STEPS: InjectionKey<ComputedRef<OpenStepSays>> = Symbol('open-steps')

/** For a conversation's pane: every row under it says of an unfinished call what is so. */
export function provideOpenSteps(
  items: () => readonly TranscriptItem[],
  away: () => boolean,
): ComputedRef<OpenStepSays> {
  const says = computed(() => openStepSays(items(), away()))
  provide(OPEN_STEPS, says)
  return says
}

/** What the call says instead of that it runs; a row with no pane over it says nothing else. */
export function useOpenStep(): OpenStepSays {
  const says = inject(OPEN_STEPS, null)
  return (callId) => says?.value(callId) ?? null
}
