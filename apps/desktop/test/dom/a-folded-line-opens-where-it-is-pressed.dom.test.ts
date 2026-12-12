import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import NoticeEntry from '../../src/renderer/src/components/NoticeEntry.vue'
import SummaryEntry from '../../src/renderer/src/components/SummaryEntry.vue'
import { mount, unmountAll } from './harness'
import { drawnReady } from './drawn'

const AT = Date.UTC(2026, 10, 11, 15, 51)
const WORDS = 'The fictional checks kept every result. '.repeat(8)

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  unmountAll()
})

for (const [name, component, item, card, says] of [
  [
    'a warning',
    NoticeEntry,
    { kind: 'notice', id: 'w', level: 'warn', text: WORDS, at: AT },
    'notice-warn',
    'what-the-notice-says',
  ],
  [
    'a summary',
    SummaryEntry,
    { kind: 'commandSummary', id: 's', description: WORDS, at: AT },
    'command-summary',
    'summary-words',
  ],
] as const) {
  it(`opens ${name} by a press on its words or time, and not while words are selected`, async () => {
    const view = mount(component, { item }, { width: 760 })
    await drawnReady()
    const toggle = view.q(card).querySelector<HTMLButtonElement>('.line-toggle')!
    const open = async (target: HTMLElement): Promise<string | null> => {
      target.click()
      await nextTick()
      return toggle.getAttribute('aria-expanded')
    }
    expect(await open(view.q(says))).toBe('true')
    expect(await open(view.q(card).querySelector<HTMLElement>('.line-time')!)).toBe('false')
    window.getSelection()!.selectAllChildren(view.q(says))
    expect(await open(view.q(says))).toBe('false')
  })
}
