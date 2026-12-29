import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import AgentRows from '../../src/renderer/src/components/AgentRows.vue'
import UsageCards from '../../src/renderer/src/components/UsageCards.vue'
import WaitingBadge from '../../src/renderer/src/components/WaitingBadge.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { useConnectionUsage } from '../../src/renderer/src/composables/useConnectionUsage'
import { processMemoryWords } from '../../src/renderer/src/lib/process-memory'
import { PARTIAL_WAITING_COUNT } from '../../src/renderer/src/lib/live-signal'
import { phoneConversationRows } from './phone-conversation-rows'
import { mount, unmountAll, type Mounted } from './harness'
import { noPhoneList, phoneAgentsOpen } from './phone-agents-open'
import { providersBridge } from '../../look/fixtures/providers'
import { railOver } from './ordinary-rail-rows.fixture'
import { throughTheClient } from './through-the-client'

afterEach(() => {
  unmountAll()
  noPhoneList()
  screenFacts().update({ processMemory: new Map(), memoryUnmeasured: null })
  Reflect.deleteProperty(window, 'api')
})

const MB = 1024 ** 2

/** The component that drew `el`: the one place a thing is drawn from, wherever it shows. */
const drawnBy = (el: Element): Component | undefined =>
  (el as unknown as { __vueParentComponent?: { type: Component } }).__vueParentComponent?.type

it('keeps an agent’s effort and the heads of the columns whole on a narrow phone', () => {
  const agent = {
    sessionId: 'sess_1',
    provider: 'claude',
    connectionId: null,
    state: { is: 'idle' },
  }
  const m = mount(AgentRows, { agents: [agent], heading: 'Agent', none: 'None' } as never, {
    width: 288,
    height: 400,
  })
  m.host.style.display = 'block'
  const line = 1.8 * parseFloat(getComputedStyle(m.host.querySelector('.labels')!).fontSize)
  const heads = [...m.host.querySelectorAll<HTMLElement>('.labels > span')]
  expect(heads.map((head) => head.textContent)).toEqual(['Agent', 'Model', 'Effort', 'Context'])
  for (const head of heads) expect(head.getBoundingClientRect().height).toBeLessThan(line)
})

/** An empty, connected Mac as the phone's shell sees it, with `shown` over it. */
const NOTHING_YET = {
  mac: 'Mac',
  conversation: null,
  conversations: [],
  minute: 0,
  waitingCount: 0,
  coverageComplete: true,
  connected: true,
}

function phone(shown: Record<string, unknown>): Mounted {
  const processMemory = async () => null
  return mount(
    throughTheClient(PhoneCompanion, { processMemory }),
    { ...NOTHING_YET, ...shown },
    { width: 390, height: 844 },
  )
}

it('says a count read in part in words, not as its asterisk', () => {
  const button = (m: Mounted) =>
    m.host.querySelector('[data-cy="waiting-badge"]')!.closest('button')!
  const part = button(phone({ waitingCount: 2, waitingPartial: true }))
  expect(part.getAttribute('aria-label')).toBe('Waiting on you 2')
  expect(part.getAttribute('aria-description')).toBe(PARTIAL_WAITING_COUNT)
  const whole = button(phone({ waitingCount: 2 }))
  expect(whole.getAttribute('aria-label')).toBeNull()
  expect(whole.getAttribute('aria-description')).toBeNull()
})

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
    expect(badge.classList.contains('badge')).toBe(true)
    expect(badge.textContent?.trim()).toBe('3*')
    expect(badge.title).toBe(PARTIAL_WAITING_COUNT)
  }
})

it("draws Status from what the Mac's usage panel reads: its count, its memory and its agent rows", async () => {
  providersBridge()
  const rows = phoneConversationRows(3)
  // Two agents work and one is open but idle; each process holds 314 MB.
  phoneAgentsOpen(rows, rows, (row) => row !== rows[2])
  const reading = {
    conversations: rows.map(({ sessionId }) => ({ conversation: sessionId, bytes: 314 * MB })),
  }
  const onThePhone = mount(
    throughTheClient(PhoneCompanion, { processMemory: async () => reading }),
    { ...NOTHING_YET, conversations: rows },
    { width: 390, height: 844 },
  )
  onThePhone.host.querySelector<HTMLElement>('.phone-status-link')!.click()
  const figures = () =>
    [...onThePhone.host.querySelectorAll('.phone-totals dd')].map((dd) => dd.textContent?.trim())
  await expect.poll(figures).toEqual(['2', processMemoryWords(3 * 314 * MB)])
  expect(onThePhone.host.querySelector('.phone-totals dt')?.textContent?.trim()).toBe(
    'working of 3 agents open',
  )

  // The Mac's own usage panel over the same window state draws the same figures and rows.
  const onTheMac = mount(
    defineComponent({
      setup() {
        const usage = useConnectionUsage()
        return () =>
          h(UsageCards, {
            groups: usage.groups.value,
            totals: usage.totals.value,
            clock: usage.clock.value,
            openKey: usage.groups.value[0]?.key ?? null,
          })
      },
    }),
    {},
  )
  const said = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim()
  const macLine = said(onTheMac.q('usage-working').parentElement)
  expect(said(onTheMac.q('usage-working'))).toContain('2')
  expect(macLine).toContain('of 3 agents open')
  expect(said(onTheMac.q('usage-memory'))).toBe(figures()[1])
  const agents = (m: Mounted) => [...m.host.querySelectorAll('[data-cy^="usage-row-"]')]
  expect(agents(onThePhone)).toHaveLength(3)
  expect(agents(onThePhone).map(said)).toEqual(agents(onTheMac).map(said))
  for (const row of agents(onThePhone)) expect(drawnBy(row)).toBe(AgentRows)
})
