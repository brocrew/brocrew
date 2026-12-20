import { defineComponent, h, nextTick, type Component } from 'vue'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import type { RailRow } from '../../src/renderer/src/composables/useRailRows'
import type { ProcessMemory } from '../../src/shared/runtime-ipc'
import { settleTicks } from '../helpers/test-timing'
import { throughTheClient } from './through-the-client'
import { phoneAgentsOpen } from './phone-agents-open'

/** The phone with `rows` running, over a Mac that answers its process memory read as given. */
export function phoneRunning(
  rows: RailRow[],
  processMemory: () => Promise<ProcessMemory | null>,
): Component {
  return throughTheClient(
    defineComponent({
      setup: () => {
        phoneAgentsOpen(rows)
        return () =>
          h(PhoneCompanion, {
            mac: 'Mac',
            connected: true,
            coverageComplete: true,
            minute: 0,
            waitingCount: 0,
            conversations: rows,
            conversation: null,
          })
      },
    }),
    { processMemory },
  )
}

/** Opens the Status page and lets its memory reading land. */
export async function openStatus(host: HTMLElement): Promise<void> {
  host.querySelector<HTMLElement>('.phone-status-link')!.click()
  await settleTicks(nextTick, { timerMs: 0 })
}
