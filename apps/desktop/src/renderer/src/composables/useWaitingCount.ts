import { onScopeDispose, shallowRef, type Ref } from 'vue'
import type { WaitingCountBridge, WaitingCountReading } from '../../../shared/attention-signals'

/**
 * 731 · **How much waits on the person, as the main process counts it.** ⚑ One number for the Dock
 * and every window: this window keeps no count of its own. `null` until main has said, which the rail
 * draws as no badge and the page answers with its own sum, never as a claim that nothing waits.
 */
export function useWaitingCount(
  bridge: WaitingCountBridge,
): Readonly<Ref<WaitingCountReading | null>> {
  const count = shallowRef<WaitingCountReading | null>(null)
  let told = false
  const stop = bridge.onWaitingCount((next, byConversation) => {
    told = true
    count.value = { count: next, byConversation }
  })
  void bridge
    .read()
    .then((read) => {
      // A count pushed while the read was out is the newer one.
      if (read !== null && !told) count.value = read
    })
    .catch((error: unknown) => console.warn('The waiting count could not be read.', error))
  onScopeDispose(stop)
  return count
}
