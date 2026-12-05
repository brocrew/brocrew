import { expect } from 'vitest'
import { nextTick } from 'vue'
import { drawnReady, lineCount } from './drawn'

export async function openWarningLine(what: HTMLElement): Promise<void> {
  const toggle = what.closest('.line-card')!.querySelector<HTMLButtonElement>('.line-toggle')!
  expect(toggle).not.toBeNull()
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(lineCount(what)).toBe(1)
  toggle.click()
  await nextTick()
  await drawnReady()
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
}
