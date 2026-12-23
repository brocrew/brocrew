import { afterEach, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { mount, paneProps, record, unmountAll } from './harness'
import { scrollLines } from './scroll-lines'

afterEach(unmountAll)

const frames = async (): Promise<void> => {
  for (let at = 0; at < 3; at += 1)
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
}

/** A full window drops its oldest entries only while this says the reader is at its end. */
it('the window knows whether the reader is away from its end, also behind another tab', async () => {
  const held = reactive(record(scrollLines(0, 60).map((message) => message.event)))
  const view = mount(ConversationPane, paneProps({ record: held }), { width: 1200, height: 700 })
  await frames()
  const box = view.q('transcript')
  expect(box.scrollHeight).toBeGreaterThan(box.clientHeight + 1_000)
  expect(held.window.readerAway).toBe(false)

  box.scrollTop -= 800
  await frames()
  expect(held.window.readerAway).toBe(true)

  view.q('main-tab-files').click()
  await nextTick()
  await frames()
  expect(box.clientHeight).toBe(0)
  expect(held.window.readerAway).toBe(true)

  view.q('main-tab-conversation').click()
  await nextTick()
  await frames()
  box.scrollTop = box.scrollHeight
  await frames()
  expect(held.window.readerAway).toBe(false)

  box.scrollTop -= 800
  await frames()
  expect(held.window.readerAway).toBe(true)
  unmountAll()
  expect(held.window.readerAway).toBe(false)
})
