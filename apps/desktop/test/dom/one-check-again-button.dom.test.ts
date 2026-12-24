import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { mount, unmountAll } from './harness'
import CheckAgainButton from '../../src/renderer/src/components/CheckAgainButton.vue'

afterEach(unmountAll)

function drawn(props: { checking: boolean; disabled?: boolean; onCheck?: () => void }) {
  const button = () =>
    h(
      CheckAgainButton,
      { class: 'bb-button', 'data-cy': 'fictional-check', ...props },
      { icon: () => h('svg', { class: 'icon' }) },
    )
  return mount(button, {}).q('fictional-check') as HTMLButtonElement
}

it.each([
  { props: { checking: false }, says: 'Check again', off: false },
  { props: { checking: true }, says: 'Checking…', off: true },
  { props: { checking: false, disabled: true }, says: 'Check again', off: true },
  { props: { checking: true, disabled: false }, says: 'Checking…', off: false },
])('$props says $says, off: $off', ({ props, says, off }) => {
  const button = drawn(props)
  expect([button.textContent?.trim(), button.disabled]).toEqual([says, off])
})

it('keeps its caller’s class, draws the icon first and asks its caller on a press', () => {
  const check = vi.fn()
  const button = drawn({ checking: false, onCheck: check })
  expect(button.className).toBe('bb-button')
  expect(button.firstElementChild?.getAttribute('class')).toBe('icon')
  button.click()
  expect(check).toHaveBeenCalledTimes(1)
})
