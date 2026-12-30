import { describe, expect, it } from 'vitest'
import {
  rowsUnreadSays,
  unreadSays,
  waitsNotReadSays,
  waitsUnreadSays,
} from '../src/renderer/src/lib/rows-unread'
import { activitySays } from '../src/renderer/src/lib/recent-activity'
import type { RecentActivityReading } from '../src/shared/recent-activity'

import { forestView } from '../src/renderer/src/lib/the-forest'
import type { ForestNode } from '../src/shared/the-whole-forest'
import { NOTHING_IT_WAITS_ON } from '../src/shared/task-wait-vocabulary'
import { forestOf, workerConversation } from './lib/forest-fixture'

const NOW = 1_800_000_000_000

describe('`rows-unread.ts` composes the rows-unread and skipped-ledger sentences', () => {
  it('unreadSays composes the rows-unread sentence and the skipped-ledger sentence, and neither survives alone at zero', () => {
    expect(unreadSays(0, undefined)).toBeNull()
    expect(unreadSays(0, 0)).toBeNull()

    expect(unreadSays(2, undefined)).toBe(rowsUnreadSays(2))
    expect(unreadSays(2, undefined)).toBe('2 entries unread; work may be missing or outdated.')

    expect(unreadSays(0, 1)).toBe('1 conversation record unread; work may be missing or outdated.')
    expect(unreadSays(0, 3)).toBe('3 conversation records unread; work may be missing or outdated.')

    expect(unreadSays(2, 1)).toBe(`${rowsUnreadSays(2)} ${unreadSays(0, 1)}`)
  })

  it('waitsNotReadSays says the WAITING sentence for a record skipped whole too, and never the work-may-be-missing sentence', () => {
    expect(waitsNotReadSays(0, undefined)).toBeNull()
    expect(waitsNotReadSays(0, 0)).toBeNull()

    expect(waitsNotReadSays(0, 1)).toBe(
      '1 conversation’s record unread; waiting status may be missing.',
    )
    expect(waitsNotReadSays(0, 2)).toBe(
      '2 conversations’ records unread; waiting status may be missing.',
    )

    expect(waitsNotReadSays(1, 1)).toBe(`${waitsUnreadSays(1)} ${waitsNotReadSays(0, 1)}`)

    for (const said of [
      waitsUnreadSays(1),
      waitsNotReadSays(0, 1),
      waitsNotReadSays(0, 2),
      waitsNotReadSays(1, 1),
    ]) {
      expect(said).not.toBeNull()
      expect(said).not.toContain('a piece of work may be missing')
    }
  })
})

function activity(
  read: RecentActivityReading['read'],
  lines: RecentActivityReading['lines'] = [],
): RecentActivityReading {
  return { window: { from: 0, to: 1 }, read, lines, capped: false } as RecentActivityReading
}

const oneLine: RecentActivityReading['lines'] = [
  {
    id: 'a',
    at: 0,
    what: 'finished',
    register: 'claimed',
    piece: { id: 'a', label: 'W1.1', title: null },
    agent: 'Ada',
    conversation: null,
  },
]

describe('Recent activity reads a record skipped whole', () => {
  it('a reading is read in part when a whole ledger was skipped, even with zero unread rows', () => {
    const skipped = {
      walk: 'one-window-over-every-agents-conversation',
      ledgers: 4,
      rowsUnread: 0,
      ledgersSkipped: 2,
    } as const
    expect(activitySays(activity(skipped, oneLine))).toBe('read-in-part')
    expect(activitySays(activity(skipped))).toBe('read-in-part')

    const whole = {
      walk: 'one-window-over-every-agents-conversation',
      ledgers: 4,
      rowsUnread: 0,
    } as const
    expect(activitySays(activity(whole, oneLine))).toBe('lines')
    expect(activitySays(activity(whole))).toBe('nothing-recorded')
  })
})

describe('every reader that draws a walk’s completeness carries the skip through', () => {
  it('the forest’s own coverage sentence names a whole record skipped, kept beside — never summed into — its unread-rows count', () => {
    const conversation = (id: string): ForestNode => workerConversation({ conversation: id })

    const forest = (rowsUnread: number, ledgersSkipped: number | undefined) => {
      const read = forestOf([conversation('sess_a')], rowsUnread)
      return forestView({
        forest: {
          ...read,
          nodes: { ...read.nodes, ...(ledgersSkipped === undefined ? {} : { ledgersSkipped }) },
        },
        atWork: null,
        waits: null,
        identities: null,
        held: new Set<string>(),
      })!
    }

    const view = forest(0, 2)
    expect(view.coverage.short).toBe(unreadSays(0, 2))
    expect(view.coverage.rowsUnread).toBe(0)

    expect(forest(0, undefined).coverage.short).toBeNull()
  })
})

describe('`NOTHING_IT_WAITS_ON`', () => {
  it('NOTHING_IT_WAITS_ON is genuinely nothing — no pending answers, no open children and no person', () => {
    expect(NOTHING_IT_WAITS_ON).toEqual({
      answers: new Set(),
      aPerson: false,
      childrenOpen: new Set(),
    })
  })
})
