import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, unmountAll } from './harness'
import ServerCheckButton from '../../src/renderer/src/components/ServerCheckButton.vue'
import SignInPanel from '../../src/renderer/src/components/SignInPanel.vue'
import ProviderDetailsSheet from '../../src/renderer/src/components/ProviderDetailsSheet.vue'

afterEach(unmountAll)

/** The one button, drawn the way a caller draws it: its own class, hook and disabled state. */
function drawn(
  props: { checking: boolean; disabled?: boolean; onCheck?: () => void },
  icon = false,
) {
  return mount(
    defineComponent({
      render: () =>
        h(
          ServerCheckButton,
          { class: 'bb-button', 'data-cy': 'fictional-check', ...props },
          icon ? { icon: () => h('svg', { class: 'icon' }) } : {},
        ),
    }),
    {},
  ).q('fictional-check') as HTMLButtonElement
}

it('says Check again, says Checking… while it checks, and turns off with the check by itself', () => {
  expect(drawn({ checking: false }).textContent?.trim()).toBe('Check again')
  const busy = drawn({ checking: true })
  expect(busy.textContent?.trim()).toBe('Checking…')
  expect(busy.disabled).toBe(true)
})

it('turns off when its caller says so, and not when its caller says not', () => {
  expect(drawn({ checking: false, disabled: true }).disabled).toBe(true)
  expect(drawn({ checking: true, disabled: false }).disabled).toBe(false)
})

it('keeps its caller’s class and hook, asks the caller on a press, and draws the icon first', () => {
  const check = vi.fn()
  const button = drawn({ checking: false, onCheck: check }, true)
  expect(button.className).toBe('bb-button')
  expect(button.firstElementChild?.getAttribute('class')).toBe('icon')
  button.click()
  expect(check).toHaveBeenCalledTimes(1)
})

it('is the button the sign-in panel and the details sheet draw', () => {
  const panel = mount(SignInPanel, {
    state: { state: 'absent', reason: 'Not signed in.' },
    signIn: { state: 'available' },
    reprovision: { state: 'available' },
    busy: 'checking',
    notice: null,
  })
  const inPanel = panel.q('sign-in-check') as HTMLButtonElement
  expect([inPanel.textContent?.trim(), inPanel.disabled]).toEqual(['Checking…', true])
  expect(inPanel.className).toContain('sign-in-secondary')

  const asked = vi.fn()
  mount(ProviderDetailsSheet, {
    provider: 'claude',
    name: 'Fictional',
    onCheck: asked,
  })
  const inSheet = [...document.body.querySelectorAll<HTMLButtonElement>('button.bb-button')].find(
    (one) => one.textContent?.trim() === 'Check again',
  )!
  inSheet.click()
  expect(asked).toHaveBeenCalledTimes(1)
})
