import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')
beforeEach(() => {
  // The rail also reads its list with every full minute. Standing at one keeps the next out of the
  // real waits below.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T12:00:00.000Z') })
  installRuntimeScreenFixture()
})
afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  disposeRuntimeScreenFixture()
  vi.useRealTimers()
})

/** Hides this window, or brings it back, as the browser says it. */
const sight = (state: DocumentVisibilityState): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}
const settled = (): Promise<void> => new Promise((done) => setTimeout(done, 1_500))

it('reads the list and the conversation on screen once each, however much moved while hidden', async () => {
  const row: ResumableSessionInfo = openableRow('/work/notes', 1)
  let listed: ResumableSessionInfo[] = [row]
  window.api.runtime.listResumable = async () => listed
  const view = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => view.all(`open-session-${row.sessionId}`).length).toBe(1)
  view.q(`open-session-${row.sessionId}`).click()
  await expect.poll(() => view.all('prompt-input').length).toBe(1)
  await settled()
  runtime.look.mockClear()
  runtime.listConversations.mockClear()

  sight('hidden')
  for (let moved = 1; moved <= 5; moved += 1) {
    listed = [{ ...row, updatedAt: row.updatedAt + moved }]
    changed({ what: 'conversations' })
  }
  await settled()
  expect(runtime.listConversations).not.toHaveBeenCalled()
  expect(runtime.look).not.toHaveBeenCalled()

  sight('visible')
  await expect.poll(() => runtime.look.mock.calls.length).toBe(1)
  await settled()
  expect(runtime.listConversations).toHaveBeenCalledOnce()
  expect(runtime.look).toHaveBeenCalledExactlyOnceWith({ sessionId: row.sessionId, claim: false })
})
