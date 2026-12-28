import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { META, mount } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }
beforeEach(installRuntimeScreenFixture)
afterEach(async () => {
  disposeRuntimeScreenFixture()
  localStorage.removeItem('brobot2.drawerWidth')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

/** The app in a window this wide, with a conversation and its panel open. */
async function windowOf(width: number) {
  await page.viewport(width, 700)
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: 'fictional-source',
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width, height: 700 })
  // The app's own page scrolls sideways where the window is narrower than the app.
  m.host.id = 'app'
  await expect.poll(() => m.all('main-tab-conversation').length).toBe(1)
  const button = () => m.q('toggle-session-panel')
  if (m.all('session-drawer').length === 0) button().click()
  await expect.poll(() => m.all('session-drawer').length).toBe(1)
  await settle()
  return { m, button }
}

// A panel of its first width stands beside the header, one pulled wide lies below it.
const PANELS = [
  ['beside the header', 'false', '394'],
  ['below the header', 'true', '560'],
] as const
it.each([480, 640, 720, 799].flatMap((width) => PANELS.map((panel) => [width, ...panel] as const)))(
  'in a window %i pixels wide, with the panel %s, its button is in view and works',
  async (width, _where, below, panelWidth) => {
    localStorage.setItem('brobot2.drawerWidth', panelWidth)
    const { m, button } = await windowOf(width)
    expect(m.q('session-drawer').closest<HTMLElement>('.pane-body')!.dataset.belowHeader).toBe(
      below,
    )
    expect(m.host.scrollWidth).toBe(800)
    const box = button().getBoundingClientRect()
    expect(box.left).toBeGreaterThan(0)
    expect(box.right).toBeLessThanOrEqual(width)
    const middle = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    expect(button().contains(middle)).toBe(true)

    await userEvent.click(button())
    await expect.poll(() => m.all('session-drawer').length).toBe(0)
    expect(button().getBoundingClientRect().right).toBeLessThanOrEqual(width)
    button().focus()
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => m.all('session-drawer').length).toBe(1)
    expect(m.host.scrollLeft).toBe(0)
  },
)

it('in a window as wide as the app the header keeps its own edge', async () => {
  const { button } = await windowOf(800)
  const header = button().closest<HTMLElement>('.session-header')!
  expect(getComputedStyle(header).paddingRight).toBe(getComputedStyle(header).paddingLeft)
})
