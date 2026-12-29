import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { conv, forestDrawn, readingOf } from './forest-fixture'
import { theTeamGraph } from './graphs-of-the-screen'

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('finds Who called whom again, with the zoom one left it at', async () => {
  runtime.forestReading.mockResolvedValue(readingOf([conv('neri', null), conv('ana', 'neri')]))
  const m = await theTeamGraph()
  const zoom = () => {
    const pane = m.host.querySelector('[data-cy="forest-rows"] .vue-flow__transformationpane')
    return pane === null ? null : new DOMMatrix(getComputedStyle(pane).transform).a
  }
  await expect.poll(() => m.all('forest-row-ana').length).toBe(1)
  for (let frame = 0; frame < 3; frame++) await forestDrawn()
  const first = zoom()!
  m.q('forest-zoom-out').click()
  await expect.poll(() => zoom()! < first - 0.05).toBe(true)
  await forestDrawn()
  const left = zoom()!
  m.q('rail-files').click()
  await expect.poll(() => m.all('team-workspace').length).toBe(0)
  m.q('nav-back').click()
  await expect.poll(() => m.all('team-workspace').length).toBe(1)
  expect(m.q('team-tab-forest').getAttribute('aria-selected')).toBe('true')
  await expect.poll(() => Math.abs((zoom() ?? 0) - left) < 0.005).toBe(true)
})
