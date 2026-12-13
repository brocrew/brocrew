import { defineComponent, h, nextTick, ref } from 'vue'
import { expect } from 'vitest'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { RailRow } from '../../src/renderer/src/composables/useRailRows'
import { paneProps, record } from '../../test/dom/harness'
import { throughTheClient } from '../../test/dom/through-the-client'
import { scene, crop, boxOf } from '../capture'
import { OPENING } from '../fixtures/conversation'
import { wearTheme } from '../fixtures/themes'

scene('phone-shared-presentation', async (stage) => {
  wearTheme('crew-night')
  localStorage.clear()
  const rows: RailRow[] = Array.from({ length: 20 }, (_, i) => ({
    sessionId: `conversation-${i + 1}`,
    section: 'agents',
    brobot: false,
    facets: { doing: 'idle' },
    standing: 'idle',
    label: `Conversation ${i + 1}`,
    named: null,
    word: 'Idle',
    provider: null,
    place: null,
    opening: null,
    elsewhere: false,
  }))
  rows.unshift({ ...rows[0]!, sessionId: 'W1', section: 'brobot', brobot: true, label: 'BroBot' })
  const held = record(OPENING)
  const surface = defineComponent({
    setup() {
      const selected = ref<string | null>(null)
      return () =>
        h(
          PhoneCompanion,
          {
            mac: 'Mac',
            connected: true,
            waitingCount: 0,
            conversations: rows,
            running: [],
            conversation: selected.value,
            onOpen: (id: string) => {
              selected.value = id
            },
          },
          {
            conversation: () =>
              h(
                ConversationPane,
                paneProps({
                  record: held,
                  desktopActions: false,
                  touch: true,
                  drawerOpen: false,
                }),
              ),
          },
        )
    },
  })
  const mounted = stage.mount(throughTheClient(surface, { processMemory: async () => null }), {})
  mounted.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await nextTick()
  expect(mounted.host.querySelectorAll('[role="button"]')).toHaveLength(16)
  await crop('phone-shared-list', boxOf(mounted.host))
  const scroller = mounted.host.querySelector<HTMLElement>(
    '[data-screen="conversations"] .phone-scroll',
  )!
  scroller.scrollTop = scroller.scrollHeight
  await crop('phone-shared-list-bottom', boxOf(mounted.host))
  mounted.host.querySelector<HTMLElement>('[role="button"]')!.click()
  await nextTick()
  const header = mounted.host.querySelector<HTMLElement>('.session-header')!
  expect(getComputedStyle(header).display).not.toBe('none')
  expect(header.classList.contains('compact')).toBe(true)
  await crop('phone-shared-conversation', boxOf(mounted.host))
})
