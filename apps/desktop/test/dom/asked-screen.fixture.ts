import './runtime-screen-fixture'
import { expect } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AsksWindow, CHANGES } from '../../src/shared/asked-of-window'
import { mount, type Mounted } from './harness'
import { settleFrames } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

let ask: AsksWindow | undefined
export const onAskedOfWindow = (listener: AsksWindow) => {
  ask = listener
  return () => (ask = undefined)
}

/** The whole window, once it takes what the assistant asks of it. */
export async function askedScreen(): Promise<Mounted> {
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => ask).toBeDefined()
  await settleFrames()
  return m
}

/** What `change_for_person` asks, with what it leaves out empty. */
export const change = (
  kind: (typeof CHANGES)[number],
  said: { readonly target?: string; readonly name?: string; readonly provider?: Provider } = {},
) => ask!({ kind, target: '', name: '', provider: '', ...said })
export const refused = (words: string) => ({
  done: false,
  says: expect.stringContaining(words),
})
