import { afterEach, expect, it, vi } from 'vitest'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { MINUTE_MS } from '../../src/renderer/src/composables/useMinuteClock'
import { unmountAll } from './harness'
import { drawnOrder, openableRow, railOver, stubbed } from './ordinary-rail-rows.fixture'

/**
 * Card 1713: an agent at work moves its conversation's "last used" time without anything being
 * announced, and the rail read its list only after an announcement. In a quiet hour a conversation
 * in use stayed far down the list, for as long as nothing was announced.
 */
afterEach(() => {
  unmountAll()
  vi.useRealTimers()
  delete stubbed().api
})

it('moves a conversation in use up within a minute, with nothing announced', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  const cwd = '/Users/alex/dev/brobot-2'
  const now = Date.now()
  const older = { ...openableRow(cwd, now - 600_000), sessionId: 'sess_older' }
  const newer = { ...openableRow(cwd, now - 300_000), sessionId: 'sess_newer' }
  const rows = { resumable: [newer, older], providerCatalogue: async () => PROVIDER_DESCRIPTORS }
  const rail = await railOver(rows, { onSelect: () => undefined }, { width: 251.68 })
  expect(drawnOrder(rail)).toEqual(['sess_newer', 'sess_older'])

  // The agent in the older one works on: main stores its time, and says nothing.
  rows.resumable = [{ ...older, updatedAt: now }, newer]
  await vi.advanceTimersByTimeAsync(MINUTE_MS)
  await expect.poll(() => drawnOrder(rail)).toEqual(['sess_older', 'sess_newer'])
})
