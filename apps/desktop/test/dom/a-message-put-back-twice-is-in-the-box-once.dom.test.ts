import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it } from 'vitest'
import { nextTick, type Component } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'

import { mount, paneProps, record, unmountAll } from './harness'

afterEach(unmountAll)

it('a cancelled message put back into a box that already holds it is not added a second time', async () => {
  const words = 'when you get a moment'
  const drafted: string[] = []
  const cancelled = record([
    { type: 'message_queued', text: words } as unknown as TranscriptEvent,
    { type: 'message_unqueued', reason: 'cancelled' } as unknown as TranscriptEvent,
  ])
  const props = paneProps({
    record: cancelled,
    handing: createAttachmentBook().handing(draftKey('fictional')),
    draft: words,
  })
  const view = mount(ConversationPane as Component, {
    ...props,
    'onUpdate:draft': (text: string) => drafted.push(text),
  })
  await nextTick()
  ;(view.q('restore-queued') as HTMLButtonElement).click()
  await nextTick()
  expect(drafted).toEqual([words])
})
