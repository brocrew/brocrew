import { phoneConversationRows } from '../../test/dom/phone-conversation-rows'
import { openStatus, phoneRunning } from '../../test/dom/phone-status-surface'
import { unmountAll } from '../../test/dom/harness'
import type { ProcessMemory } from '../../src/shared/runtime-ipc'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

scene('phone-status-memory', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  localStorage.clear()
  const rows = phoneConversationRows(3)
  async function totals(name: string, reading: () => Promise<ProcessMemory | null>) {
    const mounted = stage.mount(phoneRunning(rows, reading), {})
    await openStatus(mounted.host)
    await crop(name, boxOf(mounted.host.querySelector<HTMLElement>('.phone-totals')!))
    unmountAll()
  }
  await totals('phone-memory-measured', async () => ({
    conversations: rows.map(({ sessionId }) => ({
      conversation: sessionId,
      bytes: 314 * 1024 ** 2,
    })),
  }))
  await totals('phone-memory-not-measured', async () => ({
    conversations: [],
    unmeasured: 'Not listed just now.',
  }))
  await totals('phone-memory-not-read', async () => null)
})
