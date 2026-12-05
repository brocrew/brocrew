import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

it('shows the published PR as one browser link with its URL, icons and ledger time', async () => {
  const state = createTranscript()
  const url = 'https://github.com/fictional-bakery/checkout/pull/42'
  applyEvent(
    state,
    {
      type: 'code_change_published',
      provider: 'github',
      url,
      repo: 'fictional-bakery/checkout',
      identifier: '42',
      action: 'edited',
    },
    Date.UTC(2026, 10, 14, 1, 5),
  )
  const view = mount(TranscriptView, { items: state.items }, { width: 760 })
  await nextTick()
  const link = view.q('code-change') as HTMLAnchorElement
  expect(link.tagName).toBe('A')
  expect(link.href).toBe(url)
  expect(link.target).toBe('_blank')
  expect(link.title).toBe(url)
  expect(view.q('code-change-words').textContent).toBe('PR #42 edited · checkout')
  expect(link.querySelector('use[href="#i-branch"]')).not.toBeNull()
  expect(link.querySelector('use[href="#i-open"]')).not.toBeNull()
  expect(link.querySelector('use[href="#i-chevron"]')).toBeNull()
  expect(view.q('code-change-time').textContent?.trim()).not.toBe('')
  expect(link.getBoundingClientRect().height).toBeLessThan(60)
  const click = vi.fn((event: MouseEvent) => event.preventDefault())
  link.addEventListener('click', click, { once: true })
  link.click()
  expect(click).toHaveBeenCalledOnce()
  expect(view.all('unknown-entry')).toHaveLength(0)
})
