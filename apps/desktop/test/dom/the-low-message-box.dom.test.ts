import { afterEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import type { ClientComposerApi } from '../../src/shared/client-composer-api'
import { drawnReady } from './drawn'
import { mount, unmountAll, visible } from './harness'

afterEach(unmountAll)

const unused = (): never => {
  throw new Error('Nothing here attaches or dictates')
}
const voice = {
  supported: true,
  start: unused,
  stop: unused,
  cancel: unused,
  openSettings: unused,
  onState: () => () => {},
}
const client = desktopClient(
  unused,
  () => undefined,
  undefined,
  undefined,
  () =>
    ({
      voice,
      chooseAttachment: unused,
      pathForDroppedFile: unused,
      handDroppedPaths: unused,
      pasteImage: unused,
    }) as ClientComposerApi,
)

/** The box of an opened conversation, with Dictate, in a middle of the given width. */
async function box(props: Record<string, unknown>, width = 760) {
  await page.viewport(1100, 900)
  await drawnReady()
  const draft = ref(String(props.draft ?? ''))
  const room = ref(width)
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () =>
          h('div', { style: `width: ${room.value}px` }, [
            h(PromptComposer, {
              state: 'idle',
              canAttach: true,
              compact: true,
              ...props,
              draft: draft.value,
              'onUpdate:draft': (words: string) => (draft.value = words),
            }),
          ])
      },
    }),
    {},
    { width: 1100, height: 800 },
  )
  await nextTick()
  const text = view.q('prompt-input') as HTMLTextAreaElement
  const actions = text.parentElement!.querySelector<HTMLElement>('.actions')!
  const rect = (element: Element) => element.getBoundingClientRect()
  return {
    view,
    text,
    room,
    rect,
    actions,
    beside: () => rect(actions).left >= rect(text).right,
    below: () => rect(actions).top >= rect(text).bottom,
  }
}

it('is one line high while it is empty, with its buttons beside the text', async () => {
  const { view, text, rect, beside } = await box({})
  expect(rect(view.q('composer-band')).height).toBeLessThanOrEqual(106)
  expect(beside()).toBe(true)
  const middle = (element: Element) => (rect(element).top + rect(element).bottom) / 2
  for (const hook of ['attach-path', 'voice-mic', 'send-prompt'])
    expect(middle(view.q(hook))).toBeCloseTo(middle(text), 0)
})

it('keeps the buttons beside the last of many short lines', async () => {
  const { view, text, rect, beside } = await box({ draft: 'One line\n'.repeat(20) })
  expect(beside()).toBe(true)
  expect(text.scrollHeight).toBeGreaterThan(text.clientHeight)
  const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight)
  expect(text.clientHeight).toBe(Math.round(8 * lineHeight))
  text.scrollTop = text.scrollHeight
  expect(text.scrollTop).toBeGreaterThan(0)
  const send = rect(view.q('send-prompt'))
  expect(send.top).toBeGreaterThan(rect(text).bottom - 40)
  expect(send.bottom).toBeLessThanOrEqual(rect(text).bottom)
})

it('gives a longer line the whole width, with the buttons below it', async () => {
  const { text, rect, beside, below } = await box({ state: 'busy', draft: 'Short.' })
  expect(beside()).toBe(true)
  const low = rect(text.parentElement!).height
  text.focus()
  await userEvent.keyboard('{End} Please check the hours')
  expect(rect(text).height).toBe(rect(text.parentElement!.querySelector('.actions')!).height)
  await userEvent.keyboard(
    ', then the prices, and say what still has to be printed for the counter.',
  )
  await expect.poll(below).toBe(true)
  const inner = text.parentElement!
  const room = inner.clientWidth - 2 * Number.parseFloat(getComputedStyle(inner).paddingLeft)
  expect(rect(text).width).toBeCloseTo(room, 0)
  expect(document.activeElement).toBe(text)
  await userEvent.clear(text)
  await userEvent.keyboard('Short.')
  await expect.poll(beside).toBe(true)
  expect(rect(inner).height).toBe(low)
})

it('moves the buttons below when the text would keep less than half, and nothing typed is lost', async () => {
  const words = 'Please check the opening hours\nand the prices for the weekend too.'
  const { view, text, room, rect, beside, below } = await box({ state: 'busy', draft: words }, 860)
  expect(beside()).toBe(true)
  text.focus()
  text.setSelectionRange(7, 12)

  const stays = async () => {
    await nextTick()
    expect(view.q('prompt-input')).toBe(text)
    expect(document.activeElement).toBe(text)
    expect([text.value, text.selectionStart, text.selectionEnd]).toEqual([words, 7, 12])
    const inner = rect(text.parentElement!)
    expect(rect(text).width).toBeGreaterThan(inner.width * 0.45)
    for (const hook of [
      'attach-path',
      'voice-mic',
      'queue-prompt',
      'interrupt-send-prompt',
      'interrupt-session',
    ]) {
      expect(visible(view.q(hook)), hook).toBe(true)
      expect(rect(view.q(hook)).right, hook).toBeLessThanOrEqual(inner.right)
    }
  }
  await stays()
  await page.viewport(799, 900)
  await expect.poll(below).toBe(true)
  await stays()
  await page.viewport(860, 900)
  await expect.poll(beside).toBe(true)
  await stays()
  room.value = 560
  await stays()
  expect(below()).toBe(true)
  room.value = 860
  await stays()
  expect(beside()).toBe(true)
})

it('leaves the start page its high box with the buttons below', async () => {
  const { text, rect, below } = await box({ compact: false })
  expect(below()).toBe(true)
  expect(rect(text).height).toBeGreaterThan(60)
})
