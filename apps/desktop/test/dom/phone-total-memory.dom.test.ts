import { afterEach, expect, it, vi } from 'vitest'
import { phoneConversationRows } from './phone-conversation-rows'
import { openStatus, phoneRunning } from './phone-status-surface'
import { processMemoryWords } from '../../src/renderer/src/lib/process-memory'
import type { ProcessMemory } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const rows = phoneConversationRows(3)
const MiB = 1024 ** 2

/** The phone's Status page over a process memory reading, and the words of its total memory card. */
async function totalMemoryWords(reading: () => Promise<ProcessMemory | null>): Promise<string> {
  const processMemory = vi.fn(reading)
  const { host } = mount(phoneRunning(rows, processMemory), {})
  await openStatus(host)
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
