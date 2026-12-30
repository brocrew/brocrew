import { expect } from 'vitest'
import { nextTick } from 'vue'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { drawnReady } from '../../test/dom/drawn'
import { paneProps, record } from '../../test/dom/harness'
import { boxOf, crop, scene } from '../capture'
import { READING_THE_HEADER } from '../fixtures/conversation'

const HEADER_UPDATE =
  'I have read the header file and the stylesheet. The logo is set at 24 pixels and the spacing around it is tight on small screens. I will raise the logo to 40 pixels, add room above and below it, and then check how the page looks at phone width before I report back.'

scene('phone-conversation-layout', async (stage) => {
  await drawnReady()
  const held = record([
    ...READING_THE_HEADER,
    { type: 'assistant_message', text: HEADER_UPDATE } as TranscriptEvent,
    { type: 'user_turn', text: 'Thanks. Keep the colours as they are.' } as TranscriptEvent,
    { type: 'assistant_message', text: 'I’ll keep the colours as they are.' } as TranscriptEvent,
    { type: 'activity', phase: 'thinking', detail: '' } as TranscriptEvent,
  ])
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
  const composer = pane.host.querySelector<HTMLElement>('[data-cy="composer-band"]')!
  await nextTick()
  await crop('phone-conversation-at-tail', boxOf(transcript, composer))

  transcript.scrollTop = 0
  transcript.dispatchEvent(new Event('scroll'))
  await nextTick()
  const bar = pane.host.querySelector<HTMLButtonElement>('[data-cy="jump-to-latest"]')!
  expect(bar.getAttribute('aria-label')).toBe('Jump to latest')
  expect(transcript.contains(bar)).toBe(true)
  await crop('phone-conversation-scrolled', boxOf(transcript, composer))
})

scene('phone-running-composer', async (stage) => {
  const typing = stage.mount(PromptComposer, {
    draft: 'Please also check',
    state: 'busy',
    touch: true,
    compact: true,
    canAttach: true,
    interruptible: true,
  })
  typing.q('composer-band').style.width = '100%'
  await nextTick()
  await crop('phone-running-composer', boxOf(typing.q('composer-band')))
})
