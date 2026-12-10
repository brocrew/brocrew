import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  agentStore,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
} from './runtime-screen-fixture'
import type { CreatedSession } from '../../src/shared/runtime-ipc'
import { META, mount } from './harness'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const WORDS = 'Plan the fictional garden.'
const REFUSED = 'The fictional first send was refused.'

it('a launch whose first send is refused leaves the words only in the conversation that opened', async () => {
  const kept = recordDraftSaves()
  runtime.createSession.mockResolvedValue({
    ...META,
    sessionId: 'fictional-first',
  } as CreatedSession)
  runtime.send.mockRejectedValueOnce(new Error(REFUSED))
  const view = mount(RuntimeScreen, {})
  await expect.poll(() => agentStore.loaded.value).toBe(true)
  await expect.poll(() => view.all('prompt-input').length).toBe(1)
  const box = () => view.q('prompt-input') as HTMLTextAreaElement
  box().value = WORDS
  box().dispatchEvent(new Event('input', { bubbles: true }))
  await expect.poll(() => (view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  view.q('send-prompt').click()

  await expect.poll(() => view.host.textContent ?? '').toContain(REFUSED)
  expect(box().value).toBe(WORDS)
  kept.lastSave()
  await expect.poll(() => kept.saves.length).toBeGreaterThan(0)
  expect(kept.onFile().filter((one) => one.slot === 'new')).toEqual([])
  expect(kept.onFile().filter((one) => one.text === WORDS)).toHaveLength(1)
})
