import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { phoneAgentsOpen } from '../../test/dom/phone-agents-open'
import { expect } from 'vitest'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { phoneConversationRows, phoneWorkerRows } from '../../test/dom/phone-conversation-rows'
import { phoneStarredEntry } from '../../test/helpers/phone-starred-entry'
import { paneProps, record } from '../../test/dom/harness'
import { throughTheClient } from '../../test/dom/through-the-client'
import { scene, crop, boxOf } from '../capture'
import { OPENING } from '../fixtures/conversation'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

scene('phone-shared-presentation', async (stage) => {
  wearTheme('brocrew')
  providersBridge()
  localStorage.clear()
  const rows = phoneConversationRows(20)
  rows.unshift({ ...rows[0]!, sessionId: 'W1', section: 'brobot', brobot: true, label: 'BroBot' })
  rows.splice(2, 2, ...phoneWorkerRows())
  rows[1] = {
    ...rows[1]!,
    named: {
      label: 'W5',
      title: 'Tidy the landing page header and make the logo larger on small screens',
    },
  }
  const star = phoneStarredEntry('starred-record', 'Shorter installer walk')
  const starredEntries = new Map([
    ['starred-record', star],
    [rows[1]!.sessionId, phoneStarredEntry(rows[1]!.sessionId, 'Illustration notes')],
  ])
  const held = reactive(record(Array.from({ length: 4 }, () => OPENING).flat()))
  held.meta = { ...held.meta!, profileId: 'site-builder' }
  const surface = defineComponent({
    setup() {
      phoneAgentsOpen(rows)
      const selected = ref<string | null>(null)
      return () =>
        h(
          PhoneCompanion,
          {
            mac: 'Mac',
            connected: true,
            coverageComplete: true,
            minute: 0,
            waitingCount: 0,
            conversations: rows,
            starredEntries,
            conversation: selected.value,
            conversationReady: true,
            onOpen: (id: string) => {
              selected.value = id
            },
          },
          {
            conversation: ({ back }: { back: () => void }) =>
              h(
                ConversationPane,
                paneProps({
                  record: held,
                  fallbackTitle: selected.value === star.recordId ? star.title : undefined,
                  named: rows.find((row) => row.sessionId === selected.value)?.named,
                  onJumpToLatest: async () => {},
                  desktopActions: false,
                  goBack: back,
                  touch: true,
                  drawerOpen: false,
                }),
              ),
          },
        )
    },
  })
  const mounted = stage.mount(
    throughTheClient(surface, {
      processMemory: async () => ({
        conversations: rows.map((row) => ({ conversation: row.sessionId, bytes: 314 * 1024 ** 2 })),
      }),
    }),
    {},
  )
  mounted.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await nextTick()
  expect(mounted.host.querySelectorAll('[role="button"]')).toHaveLength(18)
  expect(mounted.host.querySelector('.rail-group')?.getAttribute('data-cy')).toBe(
    'rail-section-starred',
  )
  const listPage = mounted.host.querySelector<HTMLElement>('[data-screen="conversations"]')!
  expect(getComputedStyle(listPage).backgroundColor).toBe(
    getComputedStyle(mounted.host.querySelector('.phone-head')!).backgroundColor,
  )
  const workTitle = listPage.querySelector<HTMLElement>('.rail-copy > strong')!
  expect(getComputedStyle(workTitle).whiteSpace).toBe('nowrap')
  await crop('phone-shared-list', boxOf(mounted.host))
  const scroller = mounted.host.querySelector<HTMLElement>(
    '[data-screen="conversations"] .phone-scroll',
  )!
  scroller.scrollTop = scroller.scrollHeight
  await crop('phone-shared-list-bottom', boxOf(mounted.host))
  mounted.host.querySelector<HTMLElement>('[data-cy="open-starred-starred-record"]')!.click()
  await nextTick()
  const header = mounted.host.querySelector<HTMLElement>('.session-header')!
  expect(getComputedStyle(header).display).not.toBe('none')
  expect(header.classList.contains('compact')).toBe(true)
  expect(header.textContent).toContain(star.title)
  const bubble = mounted.host.querySelector<HTMLElement>('[data-cy="assistant-message"]')!
  expect(getComputedStyle(header).color).not.toBe(getComputedStyle(bubble).color)
  expect(getComputedStyle(header.querySelector('[data-cy="conversation-title"]')!).color).toBe(
    getComputedStyle(header).color,
  )
  expect(getComputedStyle(bubble).paddingBlockStart).toBe('10px')
  expect(getComputedStyle(bubble).paddingInlineStart).toBe('12px')
  await crop('phone-shared-conversation', boxOf(mounted.host))
  const transcript = mounted.host.querySelector<HTMLElement>('[data-cy="transcript"]')!
  expect(transcript.scrollHeight).toBeGreaterThan(transcript.clientHeight)
  transcript.scrollTop = 0
  transcript.dispatchEvent(new Event('scroll'))
  await nextTick()
  const jump = mounted.host.querySelector<HTMLElement>('[data-cy="jump-to-latest"]')!
  expect(transcript.contains(jump)).toBe(true)
  await crop('phone-shared-conversation-scrolled', boxOf(mounted.host))

  async function backToList(): Promise<void> {
    const returned = new Promise((done) =>
      window.addEventListener('popstate', done, { once: true }),
    )
    history.back()
    await returned
    await nextTick()
  }
  await backToList()
  mounted.host.querySelector<HTMLElement>('[data-cy="open-session-conversation-1"]')!.click()
  await nextTick()
  expect(mounted.q('conversation-title').textContent).toBe(rows[1]!.named!.title)
  await crop('phone-shared-work-conversation', boxOf(mounted.host))
  held.meta = {
    ...held.meta!,
    pendingApprovalMode: 'auto',
    settings: { ...held.meta!.settings, pendingModel: { value: 'next-model' } },
  }
  await nextTick()
  const pending = mounted.q('live-settings-pending')
  expect(getComputedStyle(pending).color).toBe(
    getComputedStyle(pending.closest('.session-header')!).color,
  )
  await crop('phone-shared-pending-conversation', boxOf(mounted.host))
  await backToList()
  mounted.host.querySelector<HTMLElement>('.phone-status-link')!.click()
  await nextTick()
  await new Promise((done) => setTimeout(done, 0))
  await crop('phone-shared-status', boxOf(mounted.host))
})
