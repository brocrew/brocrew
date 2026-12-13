import { expect } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { paneProps, record } from '../../test/dom/harness'
import { scrollLines } from '../../test/dom/scroll-lines'
import { boxOf, crop, scene } from '../capture'
import { READING_THE_HEADER } from '../fixtures/conversation'

scene('phone-conversation-layout', async (stage) => {
  const held = record([...READING_THE_HEADER, ...scrollLines(1, 12).map(({ event }) => event)])
  const pane = stage.mount(
    ConversationPane,
    paneProps({
      record: held,
      touch: true,
      desktopActions: false,
      onJumpToLatest: async () => {},
    }),
  )
  const transcript = pane.host.querySelector<HTMLElement>('[data-cy="transcript"]')!
  await nextTick()
  await crop('phone-conversation-at-tail', boxOf(pane.host))

  transcript.scrollTop = 0
  transcript.dispatchEvent(new Event('scroll'))
  await nextTick()
  const bar = pane.host.querySelector<HTMLButtonElement>('[data-cy="jump-to-latest"]')!
  expect(bar.textContent).toContain('Jump to latest')
  expect(transcript.contains(bar)).toBe(false)
  await crop('phone-conversation-scrolled', boxOf(pane.host))
})
