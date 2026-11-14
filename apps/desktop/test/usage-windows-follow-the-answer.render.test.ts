import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import type { ProviderUsage } from '../src/renderer/src/composables/useProviderUsage'
import { useUsageCells } from '../src/renderer/src/composables/useUsageCells'

const held = vi.hoisted(() => ({ usage: null as { value: ProviderUsage | null } | null }))
vi.mock('../src/renderer/src/composables/useProviderUsage', () => ({
  useProviderUsage: () => held.usage!,
}))
vi.mock('../src/renderer/src/composables/useMinuteClock', () => ({
  useMinuteClock: () => ({ value: 0 }),
}))
vi.mock('../src/renderer/src/composables/useWhoCalledWhom', () => ({
  useWhoCalledWhom: () => ({
    forest: { value: null },
    runningConversations: { value: null },
    processMemory: { value: new Map() },
    memoryUnmeasured: { value: null },
  }),
}))

const scope = effectScope()
afterEach(() => scope.stop())

it('distinguishes no answer, an omitted window, and reported unknown or zero amounts', () => {
  const usage = shallowRef<ProviderUsage | null>(null)
  held.usage = usage
  const out = scope.run(() => useUsageCells())!
  const keys = () => out.cells.value.map((cell) => cell.key)
  // Keep the existing initial waiting state until an actual answer says which windows arrived.
  expect(keys()).toEqual(['claude-5h', 'claude-week', 'codex-week', 'agents', 'memory'])
  expect(out.cells.value.find((cell) => cell.key === 'claude-5h')?.value).toBeNull()

  const reading = (word: string, usedPercent: number | null) => ({
    window: 'fictional native window',
    usedPercent,
    at: 0,
    resetsAt: null,
    period: { word, durationMs: null, bucket: false, bucketName: null },
  })
  usage.value = { claude: [reading('weekly', 61)], codex: [] }
  expect(keys()).toEqual(['claude-week', 'agents', 'memory'])
  expect(out.line.value).not.toContain('5h')

  usage.value = { claude: [reading('5-hour', null), reading('weekly', 0)], codex: [] }
  expect(keys()).toEqual(['claude-5h', 'claude-week', 'agents', 'memory'])
  expect(out.line.value).toContain('5h ?')
  expect(out.line.value).toContain('week 0%')
  expect(out.cells.value[0]?.value).toContain('Amount not said')

  usage.value = { claude: [reading('5-hour', 28), reading('weekly', 61)], codex: [] }
  expect(out.line.value).toContain('5h 28%')
  expect(out.line.value).toContain('week 61%')

  // A later answer can remove a formerly reported window, without retaining its old percentage.
  usage.value = { claude: [reading('weekly', 61)], codex: [] }
  expect(keys()).toEqual(['claude-week', 'agents', 'memory'])
  expect(out.line.value).not.toContain('28%')
  usage.value = { claude: [], codex: [] }
  expect(keys()).toEqual(['agents', 'memory'])
})
