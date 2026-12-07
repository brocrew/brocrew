import { expect } from 'vitest'
import { nextTick } from 'vue'

/**
 * ⛔ **Dispatched at the FOCUSED ELEMENT, not at `window`, and the difference is the whole test.**
 *
 * ⚠️ **Measured, after the first version of `command-palette.dom.test.ts` failed on all five suppression assertions.**
 * `window.dispatchEvent(…)` makes `window` the event's own target, so every listener on it —
 * capture and bubble alike — runs in the AT_TARGET phase, in REGISTRATION order. A capture listener
 * registered second therefore fires second, and `stopImmediatePropagation` stops nothing that was
 * already bound. That is not how a keystroke reaches this app: a real one targets whatever has
 * focus, `window` is the outermost ancestor, and its capture listeners genuinely run first.
 *
 * ⚑ **So the harness that would have been simpler is the harness that would have lied** — in the
 * safe direction here (it reported the claim failing when it does not), but a test whose event path
 * is not the app's event path can just as easily report a claim holding when it does not. Other
 * files in this directory dispatch at `window` because they assert that a listener RAN; that one
 * asserts that one did not, which is a question only the real path can answer.
 */
export const key = (init: KeyboardEventInit): void => {
  const target = (document.activeElement as HTMLElement | null) ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }))
}

export const cmdK = (): void => key({ key: 'k', metaKey: true })
export const find = (cy: string): HTMLElement | null =>
  document.body.querySelector<HTMLElement>(`[data-cy="${cy}"]`)
export const need = (cy: string): HTMLElement => {
  const el = find(cy)
  expect(el, `nothing with data-cy="${cy}" is in the document`).not.toBeNull()
  return el!
}
export const rowIds = (): string[] =>
  [...document.body.querySelectorAll('[data-cy^="palette-row-"]')].map(
    (el) => el.getAttribute('data-cy') ?? '',
  )
export const currentRow = (): string =>
  document.body.querySelector('[data-current="true"]')?.getAttribute('data-cy') ?? ''

export async function type(text: string): Promise<void> {
  const box = need('palette-search') as HTMLInputElement
  box.value = text
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}
