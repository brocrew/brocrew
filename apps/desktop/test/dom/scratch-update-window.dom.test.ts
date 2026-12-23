import { afterEach, it } from 'vitest'
import { page } from 'vitest/browser'
import RecoveryApp from '../../src/renderer/src/components/RecoveryApp.vue'
import { mount, unmountAll } from './harness'
import { fakeRecoveryBridge } from './recovery-fake'

// Scratch (never merged): the window while the six indexes build, as it is and as proposed.
afterEach(() => unmountAll())
const side = import.meta.env.VITE_PICTURE === 'before' ? 'before' : 'after'

for (const [name, steps] of [['no-steps', null], ['with-steps', [2, 6]]] as const)
  it(`draws the update window ${side}, ${name}`, async () => {
    const bridge = fakeRecoveryBridge({ verdict: { kind: 'working', what: 'update' } })
    let push: ((done: number, total: number) => void) | null = null
    const original = bridge.onProgress.bind(bridge)
    bridge.onProgress = (listener) => {
      push = listener
      return original(listener)
    }
    const view = mount(RecoveryApp, { bridge }, { width: 560, height: 360 })
    await new Promise((done) => setTimeout(done, 600))
    if (steps !== null) push?.(steps[0], steps[1])
    await new Promise((done) => setTimeout(done, 600))
    await page.screenshot({ element: view.host, path: `${side}-${name}.png` })
  })
