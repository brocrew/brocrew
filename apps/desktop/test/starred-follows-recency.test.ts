import { expect, it } from 'vitest'
import { starredRailRows } from '../src/renderer/src/composables/useRailSections'
import type { RailRow } from '../src/renderer/src/lib/conversation-row-view'
import { phoneStarredEntry } from './helpers/phone-starred-entry'

const row = (sessionId: string, activityAt: number | undefined): RailRow => ({
  sessionId,
  section: 'agents',
  brobot: false,
  facets: { doing: 'idle' },
  standing: 'idle',
  label: sessionId,
  named: null,
  word: 'idle',
  provider: 'claude',
  place: null,
  opening: null,
  elsewhere: false,
  ...(activityAt === undefined ? {} : { activityAt }),
})

it('orders Starred by the recency Recent uses, whatever order the starred read gave', () => {
  const entries = new Map(
    [
      phoneStarredEntry('older', 'Older'),
      { ...phoneStarredEntry('only-starred', 'Only starred'), updatedAt: 250 },
      phoneStarredEntry('newer', 'Newer'),
      phoneStarredEntry('held', 'Held here'),
    ].map((entry) => [entry.recordId!, entry]),
  )
  // A row this window holds before the listing names it has no time yet, and is newest in Recent.
  const rows = [row('held', undefined), row('newer', 300), row('older', 100)]
  const starred = starredRailRows(entries, rows)
  expect(starred.map((one) => one.sessionId)).toEqual(['held', 'newer', 'only-starred', 'older'])
  // A listed one is its rail row; one shown only from its entry is drawn from that entry.
  expect(starred[1]).toBe(rows[1])
  expect(starred[2]!.label).toBe('Only starred')
})
