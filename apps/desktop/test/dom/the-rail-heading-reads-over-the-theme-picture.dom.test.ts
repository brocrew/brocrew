import { afterEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { wearTheme } from '../../look/fixtures/themes'
import { stackingWindow } from './a-window-with-a-workflow-and-nested-agents'
import { unmountAll } from './harness'
import { paintedReadings } from './what-is-painted-under'

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }
afterEach(async () => {
  applyTheme(null)
  unmountAll()
  Reflect.deleteProperty(window, 'api')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

/** The brightest mark of BroCrew's rail picture, in the 280px square it is drawn at. */
const MARK = { x: 219.5, y: 110 }

/**
 * Where the picture falls under a line depends on how tall everything above it is, so the mark is
 * brought under the heading here rather than left to the layout.
 */
it("reads the rail's Other conversations heading with the picture's brightest mark under it", async () => {
  wearTheme('brocrew')
  const m = await stackingWindow()
  const rail = m.host.querySelector<HTMLElement>('.rail')!
  const heading = m.q('rail-other-conversations')
  heading.scrollIntoView({ block: 'center' })
  const words = document.createRange()
  words.selectNodeContents(heading)
  const line = words.getBoundingClientRect()
  const box = rail.getBoundingClientRect()
  rail.style.setProperty(
    '--rail-bg-position',
    `${line.left + line.width / 2 - box.left - MARK.x}px ${line.top + line.height / 2 - box.top - MARK.y}px`,
  )

  const readings = await paintedReadings(heading)
  const ratios = readings.flatMap(({ reading }) => (reading.is === 'read' ? [reading.ratio] : []))

  expect(ratios).toHaveLength(1)
  expect(ratios[0]).toBeGreaterThanOrEqual(4.5)
})
