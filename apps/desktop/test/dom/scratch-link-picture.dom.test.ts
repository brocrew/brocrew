import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h } from 'vue'
import MessageLinks from '../../src/renderer/src/components/MessageLinks.vue'
import MarkdownWords from '../../src/renderer/src/components/MarkdownWords.vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import type { ResolvedMessageLink } from '../../src/renderer/src/lib/message-links'
import { mount, unmountAll } from './harness'

// Scratch (never merged): a picture of a message with a made-up number nothing holds, beside a real
// one and a link written with a title. VITE_PICTURE says which side of the change it is.
const side = import.meta.env.VITE_PICTURE === 'before' ? 'before' : 'after'
afterEach(() => unmountAll())

const available: ResolvedMessageLink = {
  state: 'available',
  kind: 'piece',
  title: 'A fictional plan',
  status: 'idle',
  opens: { sessionId: 'fictional-plan' },
}
const nobody = {
  // Before the change the host answered a label no work holds with `deleted`.
  state: side === 'before' ? 'deleted' : 'none',
  kind: 'piece',
  title: null,
  status: null,
  opens: null,
} as ResolvedMessageLink

it(`draws the message ${side} the change`, async () => {
  const text =
    'Please look at W1234567890.1234567890 first, then at W2.1, which a conversation holds. ' +
    'The written link [W9.9 · A written link](brocrew://conversation/W9.9) stays a link.'
  const resolve = vi.fn(async (target: string) => (target === 'W2.1' ? available : nobody))
  const Holder = defineComponent({
    setup: () => () =>
      h(
        MessageLinks,
        { resolve, press: () => async () => true },
        {
          default: () =>
            h(
              'div',
              {
                'data-chat-theme': 'light',
                'data-picture': 'message',
                style: 'width: 340px; padding: 16px; background: #ffffff; color: #1c1c28; font-size: 16px; line-height: 1.5;',
              },
              [h(IconSprite), h(MarkdownWords, { text })],
            ),
        },
      ),
  })
  const view = mount(Holder, {}, { width: 420, height: 320 })
  await expect.poll(() => view.all('message-link').length).toBeGreaterThan(0)
  await new Promise((done) => setTimeout(done, 1500))
  await page.screenshot({ element: view.q('message-link').closest('[data-picture]')!, path: `${side}.png` })
})
