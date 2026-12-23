import { afterEach, expect, it } from 'vitest'
import { computed, defineComponent, h, ref, type Component } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import { mount, unmountAll } from './harness'
import { scrollLines } from './scroll-lines'

afterEach(unmountAll)

const frames = async (): Promise<void> => {
  for (let at = 0; at < 3; at += 1)
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
}

/** A full window drops its oldest entries in one go and folds what is left again. */
it('a reader who has scrolled up keeps the row they read when the oldest rows go', async () => {
  const from = ref(1_000)
  const to = ref(1_099)
  const items = computed(() => foldWindow(scrollLines(from.value, to.value - from.value + 1)).items)
  const view = mount(
    defineComponent({ setup: () => () => h(TranscriptView as Component, { items: items.value }) }),
    {},
    { width: 900, height: 600 },
  )
  await frames()
  const box = view.q('transcript')
  box.scrollTop -= 1_500
  await frames()
  const top = (row: HTMLElement) =>
    row.getBoundingClientRect().top - box.getBoundingClientRect().top
  const row = [...box.querySelectorAll<HTMLElement>('.entry[data-ordinal]')].find(
    (one) => top(one) >= 0,
  )!
  const ordinal = row.dataset['ordinal']
  const was = top(row)
  const tall = box.scrollHeight

  from.value += 50
  to.value += 1
  await frames()

  expect(box.scrollHeight).toBeLessThan(tall - 2_000)
  expect(box.querySelector(`.entry[data-ordinal="${ordinal}"]`), 'the row was drawn anew').toBe(row)
  expect(Math.abs(top(row) - was)).toBeLessThan(2)
})
