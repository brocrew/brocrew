import type { Provider } from '@brobot2/shared'
import type { ProviderUsageReading } from '../../src/shared/runtime-ipc'
import { nextTick } from 'vue'
import { expect } from 'vitest'
import TitleUsage from '../../src/renderer/src/components/TitleUsage.vue'
import { mount, type Mounted } from './harness'

/**
 * The title bar's usage, mounted on its own, with its panel opened by the arrow as a person opens
 * it. The panel holds the totals and one card per connection with agents open, each closed.
 */
export async function usageCards(width = 900, height = 400): Promise<Mounted> {
  const m = mount(TitleUsage, {}, { width, height })
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
  m.q('app-usage').click()
  await toggled()
  return m
}

/** A disclosure says it opened in a task of its own. */
async function toggled(): Promise<void> {
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
}

/** Every connection's card in the panel, in the order drawn. */
export function connectionCards(m: Mounted): HTMLDetailsElement[] {
  return [...m.host.querySelectorAll<HTMLDetailsElement>('details[data-cy^="usage-card-"]')]
}

/** Every pill in the title bar: one per connection with an agent running. */
export function usagePills(m: Mounted): HTMLButtonElement[] {
  return [...m.host.querySelectorAll<HTMLButtonElement>('button[data-cy^="usage-pill-"]')]
}

/** Opens a connection's card by its summary, unless it already is, and answers it. */
export async function openCard(m: Mounted, key: string): Promise<HTMLDetailsElement> {
  // A key for a connection other than the sign-in holds quotes, so it is compared, not selected.
  const card = connectionCards(m).find((one) => one.dataset['cy'] === `usage-card-${key}`)!
  expect(card, `no card for ${key}`).toBeDefined()
  if (!card.open) card.querySelector('summary')!.click()
  await toggled()
  return card
}

/** The windows an open card draws: what each says of itself, one line per window. */
export function windowsIn(card: Element): HTMLElement[] {
  return [...card.querySelectorAll<HTMLElement>('.usage-window')]
}

export const words = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** A fictional account names its windows before their measurements arrive. */
export function unreadUsage(): Record<Provider, ProviderUsageReading[]> {
  const pending = (window: string, word: string, durationMs: number): ProviderUsageReading => ({
    window,
    period: { word, durationMs, bucket: false, bucketName: null },
    usedPercent: null,
    resetsAt: null,
    at: 0,
  })
  return {
    claude: [
      pending('five_hour', '5-hour', 18_000_000),
      pending('seven_day', 'weekly', 604_800_000),
    ],
    codex: [pending('a 7-day window', 'weekly', 604_800_000)],
    opencode: [],
  }
}
