import { expect } from 'vitest'
import { nextTick } from 'vue'
import type { Mounted } from './harness'

/**
 * Press Send.
 *
 * ⚠️ **The button's `disabled` is asserted first, and that is not decoration.** A disabled button
 * swallows a click in silence, so *"no message was emitted"* would pass over a press that never
 * happened — which is the vacuous shape `258` spent an angle on.
 */
export async function press(view: Mounted): Promise<void> {
  const button = view.q('send-prompt') as HTMLButtonElement
  expect(button.disabled, 'the Send button was dark — the press proved nothing').toBe(false)
  button.click()
  await nextTick()
}

export function form(view: Mounted): HTMLElement {
  return view.q('composer-band').querySelector('form')!
}
