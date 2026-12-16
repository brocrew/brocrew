import { afterEach, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { PARTIAL_WAITING_COUNT } from '../../src/renderer/src/lib/live-signal'
import { phoneConversationRows } from './phone-conversation-rows'
import { mount, unmountAll, type Mounted } from './harness'
import { throughTheClient } from './through-the-client'

afterEach(unmountAll)

const MB = 1024 ** 2

/** The phone's shell alone, with `shown` over an empty, connected Mac. */
function shell(shown: Record<string, unknown>, bytes: number | null = null): Mounted {
  const rows = (shown['running'] ?? []) as { sessionId: string }[]
  const processMemory = async () =>
    bytes === null
      ? null
      : { conversations: rows.map((one) => ({ conversation: one.sessionId, bytes })) }
  const surface = defineComponent({
    setup: () => () =>
      h(PhoneCompanion, {
        mac: 'Mac',
        connected: true,
        coverageComplete: true,
        minute: 0,
        waitingCount: 0,
        conversations: [],
        running: [],
        conversation: null,
        ...shown,
      }),
  })
  return mount(throughTheClient(surface, { processMemory }), {}, { width: 390, height: 844 })
}

it("draws the Waiting on you tab with the Mac rail's mark and badge, starred when read in part", () => {
  const whole = shell({ waitingCount: 3 })
  const tab = whole.host.querySelector<HTMLElement>('nav button')!
  expect(tab.querySelector('svg[aria-hidden="true"] use')?.getAttribute('href')).toBe('#i-bang')
  // Its name is still what a person hears today: the words and the count.
  expect(tab.textContent?.replace(/\s+/g, ' ').trim()).toBe('Waiting on you 3')
  expect(whole.q('waiting-badge').classList.contains('badge')).toBe(true)
  expect(whole.q('waiting-badge').title).toBe('')
  whole.unmount()

  const partial = shell({ waitingCount: 3, waitingPartial: true })
  expect(partial.q('waiting-badge').textContent?.trim()).toBe('3*')
  expect(partial.q('waiting-badge').title).toBe(PARTIAL_WAITING_COUNT)
  partial.unmount()

  expect(shell({ waitingCount: 0 }).all('waiting-badge')).toHaveLength(0)
})

it("draws each running agent's memory as the Mac's memory figure, and no other figure", async () => {
  const running = phoneConversationRows(2)
  const m = shell({ conversations: running, running }, 314 * MB)
  m.host.querySelector<HTMLElement>('.phone-status-link')!.click()
  const figures = () => [...m.host.querySelectorAll<HTMLElement>('.phone-status-row .run-figure')]
  await expect.poll(() => figures().length).toBe(2)
  for (const figure of figures()) {
    expect(figure.classList.contains('memory')).toBe(true)
    expect(figure.querySelector('use')?.getAttribute('href')).toBe('#i-ram')
    expect(figure.textContent?.trim()).toBe('314 MB')
    expect(figure.title).toBe('Agent process memory; commands excluded')
  }
})
