import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import RunFigures from '../../src/renderer/src/components/RunFigures.vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import WaitingBadge from '../../src/renderer/src/components/WaitingBadge.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { DRAWER_W_MIN } from '../../src/renderer/src/lib/drawer'
import { PARTIAL_WAITING_COUNT } from '../../src/renderer/src/lib/live-signal'
import { phoneConversationRows } from './phone-conversation-rows'
import { META, drawerProps, mount, unmountAll, type Mounted } from './harness'
import { railOver } from './ordinary-rail-rows.fixture'
import { throughTheClient } from './through-the-client'
import { drawnReady } from './drawn'

afterEach(() => {
  unmountAll()
  screenFacts().update({ processMemory: new Map() })
})

const MB = 1024 ** 2

/** The component that drew `el`: the one place a thing is drawn from, wherever it shows. */
const drawnBy = (el: Element): Component | undefined =>
  (el as unknown as { __vueParentComponent?: { type: Component } }).__vueParentComponent?.type

/** An empty, connected Mac as the phone's shell sees it, with `shown` over it. */
const NOTHING_YET = {
  mac: 'Mac',
  conversation: null,
  conversations: [],
  running: [],
  minute: 0,
  waitingCount: 0,
  coverageComplete: true,
  connected: true,
}

function phone(shown: Record<string, unknown>, bytes: number | null = null): Mounted {
  const ids = ((shown['running'] ?? []) as { sessionId: string }[]).map((one) => one.sessionId)
  const processMemory = async () =>
    bytes === null ? null : { conversations: ids.map((conversation) => ({ conversation, bytes })) }
  const surface = defineComponent({
    setup: () => () => h(PhoneCompanion, { ...NOTHING_YET, ...shown }),
  })
  return mount(throughTheClient(surface, { processMemory }), {}, { width: 390, height: 844 })
}

it("draws the phone's count with the rail's own badge, starred when read in part", async () => {
  const whole = phone({ waitingCount: 3 })
  const tab = whole.host.querySelector<HTMLElement>('nav button')!
  expect(tab.querySelector('svg[aria-hidden="true"] use')?.getAttribute('href')).toBe('#i-bang')
  // Its name is still what a person hears today: the words and the count.
  expect(tab.textContent?.replace(/\s+/g, ' ').trim()).toBe('Waiting on you 3')
  expect(drawnBy(whole.q('waiting-badge'))).toBe(WaitingBadge)
  expect(whole.q('waiting-badge').title).toBe('')
  unmountAll()
  expect(phone({ waitingCount: 0 }).all('waiting-badge')).toHaveLength(0)
  unmountAll()

  const onThePhone = phone({ waitingCount: 3, waitingPartial: true }).q('waiting-badge')
  const rail = await railOver(
    { providerCatalogue: async () => PROVIDER_DESCRIPTORS },
    { needsYou: 3, needsYouPartial: true, queueLooked: true },
    { width: 252 },
  )
  const onTheRail = rail.q('waiting-badge')
  for (const badge of [onThePhone, onTheRail]) {
    expect(drawnBy(badge)).toBe(WaitingBadge)
    expect(badge.textContent?.trim()).toBe('3*')
    expect(badge.title).toBe(PARTIAL_WAITING_COUNT)
  }
})

it("draws each running agent's memory on the phone with the Mac card's memory figure", async () => {
  const running = phoneConversationRows(2)
  const m = phone({ conversations: running, running }, 314 * MB)
  m.host.querySelector<HTMLElement>('.phone-status-link')!.click()
  const onThePhone = () => [
    ...m.host.querySelectorAll<HTMLElement>('.phone-status-row .run-figure'),
  ]
  await expect.poll(() => onThePhone().length).toBe(2)

  screenFacts().update({ processMemory: new Map([[META.sessionId, 314 * MB]]) })
  const card = mount(SessionDrawer as never, drawerProps({ named: null, identities: null }), {
    width: DRAWER_W_MIN,
    height: 900,
  })
  await drawnReady()
  const onTheCard = card.q('card-run-memory')

  for (const figure of [...onThePhone(), onTheCard]) {
    expect(drawnBy(figure)).toBe(RunFigures)
    expect(figure.classList.contains('memory')).toBe(true)
    expect(figure.querySelector('use')?.getAttribute('href')).toBe('#i-ram')
    expect(figure.textContent?.trim()).toBe('314 MB')
    expect(figure.title).toBe('Agent process memory; commands excluded')
  }
})
