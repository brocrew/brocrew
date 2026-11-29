import { onScopeDispose, ref, type Ref } from 'vue'

/** The main process's count of what waits on the person: read once, then told on every change. */
export interface WaitingCountBridge {
  read(): Promise<number | null>
  onWaitingCount(listener: (count: number) => void): () => void
}

/**
 * 731 · **How much waits on the person, as the main process counts it.** ⚑ One number for the Dock
 * and every window: this window keeps no count of its own. `null` until main has said, which the rail
 * draws as no badge and the page answers with its own sum, never as a claim that nothing waits.
 */
export function useWaitingCount(
  bridge: WaitingCountBridge | undefined,
): Readonly<Ref<number | null>> {
  const count = ref<number | null>(null)
  if (bridge === undefined) return count
  let told = false
  const stop = bridge.onWaitingCount((next) => {
    told = true
    count.value = next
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
