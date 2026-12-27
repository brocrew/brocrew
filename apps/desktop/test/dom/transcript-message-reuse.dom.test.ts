import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { wearTheme } from '../../look/fixtures/themes'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { fullTime } from '../../src/renderer/src/lib/clock'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  applyTheme(null)
})

it('updates a kept reply, including its timestamp, authorship and scroll anchor', async () => {
  const state = reactive(createTranscript())
  const who = ref('First speaker')
  const originalTime = 1_797_000_000_000
  const changedTime = originalTime + 60_000
  applyEvent(state, { type: 'assistant_message', text: 'Original reply' }, originalTime, 1)
  const item = state.items[0]
  if (item?.kind !== 'assistant') throw new Error('Expected a reply')

  const view = mount(
    defineComponent({
      setup: () => () => h(TranscriptView, { items: state.items, who: who.value, touch: true }),
    }),
    {},
    { width: 390, height: 300 },
  )
  const reply = view.q('assistant-message')
  const row = reply.closest<HTMLElement>('.entry')
  expect(row?.dataset.ordinal).toBe('1')
  expect(reply.title).toBe(fullTime(originalTime))

  applyEvent(state, { type: 'user_turn', text: 'A new line' }, changedTime, 2)
  await nextTick()
  expect(view.q('assistant-message')).toBe(reply)
  expect(view.q('transcript').dataset.touch).toBe('true')

  item.text = 'Corrected reply'
  await nextTick()
  expect(reply.textContent).toContain('Corrected reply')

  item.at = changedTime
  await nextTick()
  expect(reply.title).toBe(fullTime(changedTime))

  item.ordinal = 3
  await nextTick()
  expect(row?.dataset.ordinal).toBe('3')

  who.value = 'Updated speaker'
  await nextTick()
  expect(view.q('assistant-author').textContent).toBe('Updated speaker')
})

it('keeps the focused line marked across an arrival and repaints it in the new theme', async () => {
  const state = reactive(createTranscript())
  applyEvent(state, { type: 'assistant_message', text: 'Found in history' })
  const id = state.items[0]!.id
  wearTheme('brocrew')
  const view = mount(TranscriptView, { items: state.items })
  const reply = view.q('assistant-message')
  const row = reply.closest<HTMLElement>('.entry')
  const light = getComputedStyle(reply).color

  const focusItem = view.vm.focusItem as (id: string, behavior: ScrollBehavior) => boolean
  expect(focusItem(id, 'instant')).toBe(true)
  expect(row?.classList.contains('flash')).toBe(true)
  applyEvent(state, { type: 'user_turn', text: 'A new report came in' })
  await nextTick()

  wearTheme('crew-night')
  await nextTick()
  expect(view.q('assistant-message')).toBe(reply)
  expect(row?.classList.contains('flash')).toBe(true)
  expect(getComputedStyle(reply).color).not.toBe(light)
})
