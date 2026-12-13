import { afterEach, beforeEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { META, mount } from './harness'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

async function mountDisconnected() {
  const sessionId = 'fictional-server-conversation'
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId,
      liveness: { state: 'disconnected', since: 0 },
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  await sessions.attachOpen()
  return mount(RuntimeScreen, {})
}

it('a Check again the host cannot answer says so and can be pressed again', async () => {
  const view = await mountDisconnected()
  runtime.look.mockRejectedValueOnce(new Error('The agent host did not answer.'))
  await page.getByRole('button', { name: 'Check again', exact: true }).click()
  await expect
    .poll(() => view.q('toast').textContent?.trim())
    .toBe('The agent host did not answer.')
  await expect.element(page.getByRole('button', { name: 'Check again', exact: true })).toBeVisible()
})
