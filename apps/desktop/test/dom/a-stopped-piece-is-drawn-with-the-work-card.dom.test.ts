import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { page } from 'vitest/browser'
import PersonsQueue from '../../src/renderer/src/components/PersonsQueue.vue'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { aWaitingPageWithEveryCard } from './a-waiting-page-with-every-card'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  usePersonsQueue().forget()
})

const style = (element: Element) => getComputedStyle(element)
const line = (card: Element, cls: string) => card.querySelector(`.${cls}`)!

it('on the page, a stopped piece leads with its title, and its counts and buttons are the same', async () => {
  await page.viewport(1350, 1400)
  const m = await aWaitingPageWithEveryCard(1350, 1400, true)
  m.q('waiting-pill-work').click()
  await nextTick()
  expect(m.q('waiting-pill-work').textContent).toContain('5')

  const card = m.q('waiting-stopped-work_41')
  const title = style(line(card, 'wait-what'))
  const reason = style(line(card, 'wait-says'))
  const holder = style(line(card, 'wait-who'))
  expect(title.fontWeight).toBe(style(m.q('waiting-incidents-says-work_51')).fontWeight)
  expect(parseFloat(title.fontSize)).toBeGreaterThan(parseFloat(reason.fontSize))
  expect(parseFloat(title.fontSize)).toBeGreaterThan(parseFloat(holder.fontSize))
  expect([...card.querySelectorAll('button')].map((one) => one.textContent?.trim())).toEqual([
    'Take back',
    'Close',
    'Look',
  ])

  const incident = m.q('waiting-incidents-work_51')
  expect([...incident.querySelectorAll('button')].map((one) => one.textContent?.trim())).toEqual([
    'Take back',
    'Look',
  ])
  expect(m.all('waiting-incidents-work_41')).toHaveLength(0)
})

it('in the corner, Take back, Close and Look are one size', async () => {
  await aWaitingPageWithEveryCard(1350, 1400, true).then((shown) => shown.unmount())
  await page.viewport(900, 1100)
  const m = mount(PersonsQueue as never, { floating: true }, { width: 880, height: 1080 })
  await nextTick()
  if (m.q('persons-queue-toggle').getAttribute('aria-expanded') === 'false') {
    m.q('persons-queue-toggle').click()
    await nextTick()
  }
  const buttons = ['take-back', 'close', 'look'].map((name) =>
    m.q(`persons-queue-stopped-${name}-work_41`),
  )
  const sizes = buttons.map((one) => ({
    height: Math.round(one.getBoundingClientRect().height),
    font: style(one).fontSize,
    padTop: style(one).paddingTop,
  }))
  expect(sizes[1]).toEqual(sizes[0])
  expect(sizes[2]).toEqual(sizes[0])
  expect(m.all('persons-queue-stopped-work_41')).toHaveLength(1)
})
