import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { page } from 'vitest/browser'
import { afterEach, beforeEach, expect, type Mock } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AsksWindow, CHANGES } from '../../src/shared/asked-of-window'
import { mount, windowCleanup, type Mounted } from './harness'
import { settleFrames } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

let ask: AsksWindow | undefined
export const onAskedOfWindow = (listener: AsksWindow) => {
  ask = listener
  return () => (ask = undefined)
}

/** Before each test, the window's fixture with these in main's place, and no call on them yet. */
export function withDoors(doors: Readonly<Record<string, Mock>>): void {
  beforeEach(() => {
    installRuntimeScreenFixture()
    for (const door of Object.values(doors)) door.mockClear()
    Object.assign(window.api.runtime, doors)
    window.api = { ...window.api, onAskedOfWindow }
  })
  const cleanUp = windowCleanup()
  afterEach(async () => {
    disposeRuntimeScreenFixture()
    await cleanUp()
  })
}

/** The whole window, once it takes what the assistant asks of it. */
export async function askedScreen(): Promise<Mounted> {
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => ask).toBeDefined()
  await settleFrames()
  return m
}

/** The window with an available conversation that is not open in it. */
export async function askedConversation(sessionId: string, title: string): Promise<Mounted> {
  await page.viewport(1200, 800)
  await sessions.attachOpen()
  const m = await askedScreen()
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title,
    status: 'Idle',
    opens: { sessionId },
  })
  return m
}

/** Asks the window, as main does. */
export const control: AsksWindow = (asked) => ask!(asked)

/** What `change_for_person` asks, with what it leaves out empty. */
export const change = (
  kind: (typeof CHANGES)[number],
  said: { readonly target?: string; readonly name?: string; readonly provider?: Provider } = {},
) => ask!({ kind, target: '', name: '', provider: '', ...said })
export const refused = (words: string) => ({
  done: false,
  says: expect.stringContaining(words),
})
