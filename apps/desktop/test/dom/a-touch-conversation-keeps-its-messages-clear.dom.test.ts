import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import { scrollLines } from './scroll-lines'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

it('tells the pane when the way back is on offer, and draws no pill over the messages', async () => {
  const offered: boolean[] = []
  const items = foldWindow(scrollLines(1, 60)).items
  const host = mount(
    defineComponent({
      setup: () => () =>
        h(TranscriptView as Component, {
          items,
          atTail: true,
          touch: true,
          jumpToLatest: async () => {},
          onBehind: (shown: boolean) => offered.push(shown),
        }),
    }),
    {},
    { width: 390, height: 500 },
  )
  await nextTick()
  const box = host.q('transcript')
  expect(offered.at(-1)).toBe(false)
  box.scrollTop = 0
  box.dispatchEvent(new Event('scroll'))
  await nextTick()
  await nextTick()
  expect(offered.at(-1)).toBe(true)
  expect(host.host.querySelector('[data-cy="jump-to-latest"]')).toBeNull()
  box.scrollTop = box.scrollHeight
  box.dispatchEvent(new Event('scroll'))
  await nextTick()
  await nextTick()
  expect(offered.at(-1)).toBe(false)
})

const composer = (props: Record<string, unknown>) =>
  mount(
    defineComponent({
      setup: () => () =>
        h(PromptComposer as Component, { draft: '', touch: true, who: 'Ada', ...props }),
    }),
    {},
    { width: 390 },
  ).host

it('says a working turn once, in the box, and keeps the other words under it', async () => {
  const working = ref(composer({ state: 'busy' }))
  expect(working.value.querySelector('textarea')?.placeholder).toBe(
    'Ada is working — type to queue a message…',
  )
  expect(working.value.querySelector('[data-cy="composer-hint"]')).toBeNull()
  unmountAll()
  const stopping = composer({ state: 'busy', stopUnanswered: 'Codex has not answered the stop' })
  expect(stopping.querySelector('[data-cy="composer-hint"]')?.textContent).toContain(
    'Codex has not answered the stop',
  )
  unmountAll()
  const starting = composer({ state: 'starting' })
  expect(starting.querySelector('[data-cy="cancel-launch"]')).not.toBeNull()
})
