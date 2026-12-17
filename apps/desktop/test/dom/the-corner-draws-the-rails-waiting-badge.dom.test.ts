import { afterEach, expect, it } from 'vitest'
import { nextTick, type Component } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import WaitingBadge from '../../src/renderer/src/components/WaitingBadge.vue'
import { PARTIAL_WAITING_COUNT } from '../../src/renderer/src/lib/live-signal'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { mount, unmountAll } from './harness'
import { railOver } from './ordinary-rail-rows.fixture'
import { asked, supply } from './persons-queue.fixture'

afterEach(() => {
  unmountAll()
  usePersonsQueue().forget()
})

it("draws the corner count with the rail's badge, including partial and empty counts", async () => {
  supply(
    ['one', 'two', 'three'].map((requestId) => asked({ requestId, askedBy: `sess_${requestId}` })),
    { decisions: null },
  )
  const corner = mount(OverlayHost, { label: 'A sheet' })
  const rail = await railOver(
    { providerCatalogue: async () => PROVIDER_DESCRIPTORS },
    { needsYou: 3, needsYouPartial: true, queueLooked: true },
    { width: 252 },
  )
  for (const badge of [corner.q('persons-queue-count'), rail.q('waiting-badge')]) {
    expect(
      (badge as unknown as { __vueParentComponent: { type: Component } }).__vueParentComponent.type,
    ).toBe(WaitingBadge)
    expect(badge.textContent?.trim()).toBe('3*')
    expect(badge.title).toBe(PARTIAL_WAITING_COUNT)
  }
  corner.q('persons-queue-toggle').click()
  await nextTick()
  expect(corner.q('persons-queue-count').textContent?.trim()).toBe('3*')

  supply(null, { decisions: [] })
  await nextTick()
  expect(corner.q('persons-queue-count').textContent?.trim()).toBe('*')
  corner.q('persons-queue-toggle').click()
  await nextTick()
  expect(corner.q('persons-queue-count').textContent?.trim()).toBe('*')

  supply([], { decisions: [] })
  await nextTick()
  expect(corner.all('persons-queue-count')).toHaveLength(0)
})
