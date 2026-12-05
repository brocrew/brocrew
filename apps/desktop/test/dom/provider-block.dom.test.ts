import { afterEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { createTranscript, applyEvent } from '../../src/renderer/src/lib/transcript'
import { mount, windowCleanup } from './harness'
import { drawnReady } from './drawn'
import { openWarningLine } from './open-warning-line'
import { holdTheCatalogue } from '../lib/answered-catalogue'

holdTheCatalogue()

afterEach(windowCleanup())

const reason = 'The fictional request was declined. Try rephrasing your request.'

it.each([false, true])(
  'draws the block once using the same notice row, with a separate usage limit: %s',
  async (limited) => {
    await page.viewport(1000, 800)
    const state = createTranscript()
    const error = {
      type: 'error',
      message: reason,
      fatal: false,
      presentation: {
        message: `Codex blocked this message: ${reason}`,
        providersWords: true,
        level: 'warn',
        terminal: false,
        repeat: 'same-message-once',
      },
    } as const
    applyEvent(state, { type: 'user_turn', text: 'Review the fictional example.' }, 1000)
    applyEvent(state, error, 2000)
    applyEvent(state, error, 2001)
    applyEvent(
      state,
      {
        type: 'turn',
        state: 'failed',
        ...(limited
          ? { limit: { provider: 'codex' as const, window: 'fictional-window', resetsAt: 3600000 } }
          : {}),
        blocked: {
          because: 'blocked-by-provider',
          reason,
          message: `Codex blocked this message: ${reason}`,
        },
      },
      2002,
    )
    const view = mount(TranscriptView, { items: state.items }, { width: 760 })
    await nextTick()
    expect(view.all('notice-warn')).toHaveLength(limited ? 2 : 1)
    const words = view.q('what-the-notice-says')
    expect(words.textContent).toBe(`Codex blocked this message: ${reason}`)
    expect(words.title).toBe(`Codex blocked this message: ${reason}`)
    expect(words.classList.contains('providers-words')).toBe(true)
    expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(
      view.q('notice-warn').getBoundingClientRect().right,
    )
    await drawnReady()
    await openWarningLine(words)
    expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth)
    expect(view.host.textContent).not.toContain('turn failed')
    if (limited)
      expect(view.host.textContent).toContain('Codex’s usage limit was reached; it resets at ')
    if (import.meta.env.VITE_PROVIDER_BLOCK_CAPTURE)
      await page.screenshot({
        element: view.host,
        path: import.meta.env.VITE_PROVIDER_BLOCK_CAPTURE.replace(
          /\.png$/,
          limited ? '-with-limit.png' : '.png',
        ),
      })
  },
)
