import { expect, it } from 'vitest'
import { homeAttention } from '../src/renderer/src/lib/home-attention'

/** 731 · the page header says the number the rail badge and the Dock say, once main has counted. */
it('takes main’s number as the total, and its own sum until main has said', () => {
  const rows = { requests: [], onlyYou: 2, unread: false }
  expect(homeAttention({ ...rows, counted: null }).total).toBe(2)
  expect(homeAttention(rows).total).toBe(2)
  const counted = homeAttention({ ...rows, counted: 5 })
  expect(counted.total).toBe(5)
  expect(counted.stat).toBe('5 items')
  expect(counted.onlyYou).toBe(2)
})

it('is quiet only when main counts nothing and no list failed to answer', () => {
  expect(homeAttention({ requests: [], onlyYou: 0, unread: false, counted: 0 }).quiet).toBe(true)
  expect(homeAttention({ requests: [], onlyYou: 0, unread: true, counted: 0 }).quiet).toBe(false)
  // Main has not counted rows already drawn: not quiet, and the words follow the rows.
  const lagging = homeAttention({ requests: [], onlyYou: 3, unread: false, counted: 0 })
  expect(lagging.quiet).toBe(false)
  expect(lagging.intro).toBe('3 items below are waiting on you.')
})

it('says something is still being read when main counts more than the page has drawn yet', () => {
  const ahead = homeAttention({ requests: [], onlyYou: 0, unread: false, counted: 2 })
  expect(ahead.quiet).toBe(false)
  expect(ahead.stat).toBe('2 items')
  expect(ahead.intro).toBe('Something waiting on you is still being read.')
})
