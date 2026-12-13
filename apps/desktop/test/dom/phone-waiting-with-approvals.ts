import { defineComponent, h, nextTick } from 'vue'
import { expect } from 'vitest'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import WaitingOnYou from '../../src/renderer/src/components/WaitingOnYou.vue'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { aWaitingPageWithEveryCard, NOW } from './a-waiting-page-with-every-card'
import { mount, type Mounted } from './harness'
import { throughTheClient } from './through-the-client'

export async function phoneWaitingWithApprovals(width: number, height: number): Promise<Mounted> {
  localStorage.clear()
  const supplied = await aWaitingPageWithEveryCard(width, height, false, true)
  supplied.unmount()
  const persons = usePersonsQueue()
  const surface = defineComponent({
    setup() {
      return () =>
        h(
          PhoneCompanion,
          {
            mac: 'Mac',
            connected: true,
            coverageComplete: true,
            minute: 0,
            waitingCount: persons.corner.value?.count ?? 0,
            conversations: [],
            running: [],
            conversation: null,
          },
          { waiting: () => h(WaitingOnYou, { stack: true, needsYou: [], clock: NOW }) },
        )
    },
  })
  const mounted = mount(throughTheClient(surface, {}), {}, { width, height })
  await nextTick()
  return mounted
}

export function assertPhoneWaitingApprovals(mounted: Mounted, width: number, height: number): void {
  const notice = mounted.q('persons-queue-walls')
  const noticeBox = notice.getBoundingClientRect()
  const cards = [...mounted.host.querySelectorAll<HTMLElement>('.pq-row')]
  expect(notice.closest('.page-head')).not.toBeNull()
  expect(noticeBox.height).toBeGreaterThan(0)
  expect(noticeBox.top).toBeGreaterThanOrEqual(0)
  expect(noticeBox.bottom).toBeLessThan(height)
  expect(cards).toHaveLength(3)
  expect(cards.map((card) => card.textContent).join(' ')).toContain('npm test')
  expect(mounted.all('permission-detail')).toHaveLength(3)
  expect(mounted.all('permission-allow')).toHaveLength(3)
  expect(mounted.all('permission-deny')).toHaveLength(3)
  for (const card of cards) {
    const box = card.getBoundingClientRect()
    expect(box.height).toBeGreaterThan(0)
    expect(box.top).toBeGreaterThanOrEqual(noticeBox.bottom)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(width + 1)
  }
  expect(cards[0]!.getBoundingClientRect().top).toBeLessThan(height - 44)
  const shell = mounted.host.querySelector<HTMLElement>('.phone-companion')!
  expect(shell.scrollWidth).toBeLessThanOrEqual(width)
}
