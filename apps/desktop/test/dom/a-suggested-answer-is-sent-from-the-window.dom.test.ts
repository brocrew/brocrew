import { afterEach, beforeEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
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

const sessionId = 'fictional-garden'
const TYPED = 'Half a thought'

async function openedWithWords() {
  const event = {
    type: 'assistant_message',
    text: 'Which bed first?',
    questions: [{ title: 'Which bed first?', options: ['North', 'South'] }],
  }
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId,
      handover: 'attached',
      history: { entries: [{ ordinal: 1, at: 1, event }], from: 0, hasOlder: false },
    } as unknown as ResumedSession,
  ])
  await sessions.attachOpen()
  const view = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => view.all('asked-choice').length).toBe(2)
  const box = view.q('prompt-input') as HTMLTextAreaElement
  box.value = TYPED
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  return { north: view.all('asked-choice')[0]!, box }
}

it('sends a pressed suggested answer and leaves the typed words alone', async () => {
  runtime.send.mockResolvedValueOnce(undefined)
  const { north, box } = await openedWithWords()
  north.click()
  await expect.poll(() => runtime.send.mock.calls.length).toBe(1)
  expect(runtime.send.mock.calls[0]?.[0]).toMatchObject({ sessionId, text: 'North' })
  expect(box.value).toBe(TYPED)
})

it('puts a suggested answer that was refused into the box, below the typed words', async () => {
  runtime.send.mockRejectedValueOnce(new Error('The fictional agent has closed.'))
  const { north, box } = await openedWithWords()
  north.click()
  await expect.poll(() => box.value).toBe(`${TYPED}\n\nNorth`)
})
