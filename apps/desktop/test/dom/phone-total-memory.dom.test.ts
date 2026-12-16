import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { phoneConversationRows } from './phone-conversation-rows'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { processMemoryWords } from '../../src/renderer/src/lib/process-memory'
import type { ProcessMemory } from '../../src/shared/runtime-ipc'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'
import { throughTheClient } from './through-the-client'

afterEach(unmountAll)

const rows = phoneConversationRows(3)
const MiB = 1024 ** 2

/** The phone's Status page over a process memory reading, and the words of its total memory card. */
async function totalMemoryWords(reading: () => Promise<ProcessMemory | null>): Promise<string> {
  const processMemory = vi.fn(reading)
  const { host } = mount(
    throughTheClient(
      defineComponent({
        setup: () => () =>
          h(PhoneCompanion, {
            mac: 'Mac',
            connected: true,
            coverageComplete: true,
            minute: 0,
            waitingCount: 0,
            conversations: rows,
            running: rows,
            conversation: null,
          }),
      }),
      { processMemory },
    ),
    {},
  )
  host.querySelector<HTMLElement>('.phone-status-link')!.click()
  await settleTicks(nextTick, { timerMs: 0 })
  expect(processMemory).toHaveBeenCalled()
  return host.querySelectorAll('.phone-totals dd')[1]!.textContent!.trim()
}

it('adds up what each running agent holds, as it did', async () => {
  expect(
    await totalMemoryWords(async () => ({
      conversations: rows.map(({ sessionId }) => ({ conversation: sessionId, bytes: 314 * MiB })),
    })),
  ).toBe(processMemoryWords(3 * 314 * MiB))
})

it('says not measured where main could measure no process', async () => {
  expect(
    await totalMemoryWords(async () => ({ conversations: [], unmeasured: 'Not listed just now.' })),
  ).toBe('not measured')
})

it('says not read yet while a running agent has no figure', async () => {
  expect(
    await totalMemoryWords(async () => ({
      conversations: [{ conversation: rows[0]!.sessionId, bytes: 314 * MiB }],
    })),
  ).toBe('not read yet')
})

it('says not read yet where the reading did not come', async () => {
  expect(await totalMemoryWords(async () => null)).toBe('not read yet')
})
