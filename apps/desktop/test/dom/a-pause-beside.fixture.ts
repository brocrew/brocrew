import { h } from 'vue'
import PausedStrip from '../../src/renderer/src/components/PausedStrip.vue'
import { usePause } from '../../src/renderer/src/composables/usePause'
import type { PauseAct } from '../../src/shared/runtime-ipc'
import { mount } from './harness'

/** The person's Pause and Resume, beside what a test draws. */
export function aPauseBeside(): { pause(): Promise<void>; resume(): void } {
  const pause = async (act: PauseAct) => act === 'pause'
  Object.assign(window, { api: { runtime: { pause } } })
  let everyone!: ReturnType<typeof usePause>
  const strip = mount(
    {
      setup() {
        everyone = usePause()
        return () => h(PausedStrip)
      },
    },
    {},
  )
  return { pause: () => everyone.act('pause'), resume: () => strip.q('resume').click() }
}
