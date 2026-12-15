import { expect, it } from 'vitest'
import { derivePieces } from '../src/shared/tasks'
import type { PersistedEventInfo } from '../src/shared/conversation-events'

const entries: PersistedEventInfo[] = [
  {
    ordinal: 4,
    at: 10,
    event: {
      type: 'work_given',
      piece: 'piece',
      label: 'W1.1',
      parent: 'root',
      title: 'Fictional work',
      brief: 'Finish the work.',
      givenBy: 'giver',
    },
  },
  { ordinal: 9, at: 20, event: { type: 'work_restarted', pieces: ['piece'] } },
]

it('calls a stall observer on the supplied options at the stall', () => {
  const calls: unknown[] = []
  const options = {
    trackChanges: true,
    onStall(piece: string, ordinal: number) {
      calls.push([this === options, piece, ordinal])
    },
  }
  derivePieces('owner', entries, options)
  expect(calls).toEqual([[true, 'piece', 9]])
})

it('does not read a stall observer when no piece stalls', () => {
  let reads = 0
  derivePieces('owner', entries.slice(0, 1), {
    get onStall() {
      reads++
      return undefined
    },
  })
  expect(reads).toBe(0)
})

it('reads change tracking after the completion diagnostic', () => {
  let tracking = false
  const rows = derivePieces('owner', entries, {
    get trackChanges() {
      return tracking
    },
    checkState(_state, complete) {
      if (complete) tracking = true
    },
  })
  expect(rows[0]).toHaveProperty('lastRecordedChangeAt', null)
})
