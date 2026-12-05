import { afterEach, expect, it } from 'vitest'
import { commands, page } from 'vitest/browser'
import { nextTick } from 'vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { mount, unmountAll } from '../../test/dom/harness'
import { wearTheme } from '../fixtures/themes'
import { windowStage } from '../fixtures/window'

const DIR = (import.meta.env as Record<string, string>)['LOOK_DIR'] ?? 'look-out'
const URL = 'https://github.com/fictional-bakery/checkout/pull/42'
const EVENTS: unknown[] = [
  { type: 'user_turn', text: 'Fix the checkout button on mobile and open a pull request.' },
  { type: 'status', state: 'working' },
  {
    type: 'command_summary',
    description:
      'Ran pnpm test on the checkout package: 128 passed, 2 skipped (payment sandbox offline), 0 failed, in 41 s, with coverage at 87% for the cart module.',
  },
  {
    type: 'code_change_published',
    provider: 'github',
    url: URL,
    repo: 'fictional-bakery/checkout',
    identifier: '42',
    action: 'edited',
  },
  {
    type: 'assistant_message',
    text: 'The button was hidden behind the cookie banner on small screens. Fixed, and the pull request is updated.',
  },
  {
    type: 'turn_summary',
    status: 'completed',
    detail:
      'Moved the checkout button above the cookie banner on screens under 480 px, added a test for the overlap, and pushed the fix to the open pull request for review by Ada',
    needsAction: 'Review the pull request',
  },
  { type: 'turn', state: 'completed' },
  { type: 'status', state: 'idle' },
  {
    type: 'error',
    message:
      'claude is approaching its rate limit (seven_day) — 91% used; resets 2026-11-16T09:00:00.000Z; new turns may slow down until then',
    fatal: false,
  },
]
const NOW = Date.now()
const MORE: readonly [unknown, number][] = EVENTS.map((event, index) => [
  event,
  NOW - (EVENTS.length - index) * 60_000,
])

async function settle(ms = 300): Promise<void> {
  await document.fonts.ready
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((done) => requestAnimationFrame(() => done(null)))
  }
  await new Promise((done) => setTimeout(done, ms))
}

afterEach(() => {
  unmountAll()
  applyTheme(null)
})

for (const theme of ['classic', 'crew-night'] as const) {
  for (const width of [1180, 760]) {
    it(`captures the implemented cards in ${theme} at ${width}`, async () => {
      if (theme === 'classic') applyTheme(null)
      else wearTheme(theme)
      await page.viewport(width, 900)
      document.body.style.margin = '0'
      mount(IconSprite, {}, { width: 1, height: 1 }).host.style.position = 'absolute'
      const view = mount(
        windowStage({ titleBar: true, more: MORE, pane: { drawerOpen: false } }),
        {},
        { width, height: 900 },
      )
      await settle(600)
      const command = view.q('command-summary').querySelector<HTMLButtonElement>('.line-toggle')!
      const turn = view.q('turn-summary').querySelector<HTMLButtonElement>('.line-toggle')!
      const warning = view.q('notice-warn').querySelector<HTMLButtonElement>('.line-toggle')!
      for (const toggle of [command, turn, warning]) {
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
      }
      const link = view.q('code-change') as HTMLAnchorElement
      expect(link.href).toBe(URL)
      expect(link.target).toBe('_blank')
      expect(link.title).toBe(URL)
      expect(view.q('code-change-words').textContent).toBe('PR #42 edited · checkout')
      expect(link.querySelector('[href="#i-chevron"]')).toBeNull()

      const label = document.createElement('div')
      label.style.cssText =
        'position:fixed;left:50%;top:4px;transform:translateX(-50%);z-index:2147483647;padding:6px 12px;border-radius:999px;background:#1f2937;color:#fff;font:600 12px/1.3 Inter,system-ui,sans-serif;white-space:nowrap'
      document.body.append(label)
      try {
        for (const state of ['closed', 'expanded']) {
          if (state === 'expanded') {
            turn.click()
            warning.click()
            await settle(200)
            expect(turn.getAttribute('aria-expanded')).toBe('true')
            expect(warning.getAttribute('aria-expanded')).toBe('true')
          }
          turn.scrollIntoView({ block: 'center' })
          label.textContent = `Implementation · fake data · ${state}`
          await settle(100)
          const suffix = state === 'expanded' ? '-expanded' : ''
          await commands.saveLook(
            `${DIR}/implementation-${theme}-${width}${suffix}.png`,
            await page.screenshot({ save: false }),
          )
        }
      } finally {
        label.remove()
      }
    })
  }
}
