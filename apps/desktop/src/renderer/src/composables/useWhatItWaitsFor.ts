import { computed, type ComputedRef } from 'vue'
import type { QueuedMessageDisclosure } from '../../../shared/runtime-ipc'
import { messageLimitDisplay, type MessageLimitDisplay } from '../lib/provider-limit-status'
import type { QueuedItem, TranscriptItem } from '../lib/transcript'
import { everyoneIsPaused } from './usePause'

/** What a waiting message waits for, where that is more than the end of the running turn. */
export function useWhatItWaitsFor(
  props: Readonly<{
    item: QueuedItem | { readonly kind: Exclude<TranscriptItem['kind'], 'queued'> }
    holdDisclosure?: QueuedMessageDisclosure | null
    limitNow?: number
    recorded?: boolean
  }>,
): ComputedRef<MessageLimitDisplay | null> {
  return computed(() =>
    props.item.kind === 'queued' && props.item.outcome === null
      ? messageLimitDisplay(
          props.holdDisclosure,
          props.limitNow ?? Date.now(),
          props.recorded === true && everyoneIsPaused.value,
        )
      : null,
  )
}
