import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  openTheFictionalSource,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount } from './harness'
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
  await openTheFictionalSource()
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

// Beside a panel of its first width the header needs 300 pixels in view; else the panel lies below it.
const WINDOWS = [
  [480, '394', 'true'],
  [640, '394', 'true'],
  [720, '394', 'true'],
  [799, '394', 'false'],
  [480, '560', 'true'],
  [640, '560', 'true'],
  [720, '560', 'true'],
  [799, '560', 'true'],
] as const
it.each(WINDOWS)(
  'in a window %i pixels wide, with a panel of %s, its button is in view and works',
  async (width, panelWidth, below) => {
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

it.each(WINDOWS)(
  'in a window %i pixels wide, a panel of %s is in view as a whole, with its edge to pull',
  async (width, panelWidth) => {
    localStorage.setItem('brobot2.drawerWidth', panelWidth)
    const { m } = await windowOf(width)
    const panel = m.q('session-drawer').getBoundingClientRect()
    const pane = m.q('conversation-pane').getBoundingClientRect()
    expect(panel.right).toBeCloseTo(width)
    expect(panel.left).toBeGreaterThanOrEqual(pane.left)
    expect(panel.width).toBe(Math.min(Number(panelWidth), Math.floor(width - pane.left)))
    const edge = m.q('drawer-divider').getBoundingClientRect()
    expect(edge.left + edge.width / 2).toBeCloseTo(panel.left)
  },
)

it('follows the window below the width of the app, and takes its own width again', async () => {
  localStorage.setItem('brobot2.drawerWidth', '560')
  const { m } = await windowOf(790)
  const panel = () => m.q('session-drawer').getBoundingClientRect()
  expect(panel().width).toBe(560)
  await page.viewport(500, 700)
  await expect.poll(() => panel().right).toBeCloseTo(500)
  const pane = m.q('conversation-pane').getBoundingClientRect()
  await expect.poll(() => panel().width).toBe(Math.floor(500 - pane.left))
  await page.viewport(790, 700)
  await expect.poll(() => panel().width).toBe(560)
  expect(panel().right).toBeCloseTo(790)
})
