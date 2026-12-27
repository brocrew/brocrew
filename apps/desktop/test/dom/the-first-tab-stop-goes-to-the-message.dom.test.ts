import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, ref } from 'vue'
import GoToTheMessage from '../../src/renderer/src/components/GoToTheMessage.vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { mount, unmountAll } from './harness'

/** Past the menu and the header in one stop, with nothing for the eye until Tab reaches it. */

afterEach(unmountAll)

function window_() {
  const state = ref<'idle' | 'frozen'>('idle')
  const hidden = ref(false)
  const Host = defineComponent({
    name: 'WindowHost',
    setup: () => () =>
      h('div', [
        h(GoToTheMessage),
        h('button', { type: 'button' }, 'A menu entry'),
        h('div', { 'data-cy': 'the-column', style: { display: hidden.value ? 'none' : '' } }, [
          h(PromptComposer, { draft: '', state: state.value, who: 'BroBot' }),
        ]),
      ]),
  })
  const m = mount(Host, {}, { width: 800, height: 500 })
  const stop = () => m.host.querySelector<HTMLButtonElement>('[data-cy="go-to-message"]')
  return { m, state, hidden, stop }
}

it('is the first Tab stop, seen only there, and takes the caret to the box', async () => {
  const { m, stop } = window_()
  await expect.poll(stop).not.toBeNull()
  expect(stop()!.getBoundingClientRect().width).toBeLessThanOrEqual(1)
  ;(document.activeElement as HTMLElement | null)?.blur()
  await userEvent.tab()
  expect(document.activeElement).toBe(stop())
  expect(stop()!.getBoundingClientRect().width).toBeGreaterThan(40)
  await userEvent.keyboard('{Enter}')
  expect(document.activeElement).toBe(m.q('prompt-input'))
})

it('is not there while no box is on screen or takes typing', async () => {
  const { state, hidden, stop } = window_()
  await expect.poll(stop).not.toBeNull()
  state.value = 'frozen'
  await expect.poll(stop).toBeNull()
  state.value = 'idle'
  await expect.poll(stop).not.toBeNull()
  hidden.value = true
  await expect.poll(stop).toBeNull()
})

it('reaches a box that takes no Tab because a panel floats over it', async () => {
  const { m, stop } = window_()
  await expect.poll(stop).not.toBeNull()
  m.q('the-column').inert = true
  stop()!.click()
  expect(document.activeElement).toBe(m.q('prompt-input'))
})
