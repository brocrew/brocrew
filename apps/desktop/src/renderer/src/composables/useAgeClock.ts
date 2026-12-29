import { onScopeDispose, readonly, ref, type Ref } from 'vue'

const TICK_MS = 10_000

/**
 * One clock for every list that says how long ago work was given, so the same moment reads the same
 * in each. An age under a minute is said in seconds, so it moves every ten seconds.
 */
const clock = ref(Date.now())
let lists = 0
let timer: ReturnType<typeof setInterval> | undefined

export function useAgeClock(): Readonly<Ref<number>> {
  clock.value = Date.now()
  if (lists++ === 0) {
    timer = setInterval(() => (clock.value = Date.now()), TICK_MS)
    // A list rendered on the server in a test never unmounts; its timer must not hold the process.
    ;(timer as unknown as { unref?: () => void }).unref?.()
  }
  onScopeDispose(() => {
    if (--lists === 0) clearInterval(timer)
  })
  return readonly(clock)
}
