import { expect, it } from 'vitest'
import type { ConversationRowView } from '../src/renderer/src/lib/conversation-row'
import { phoneGroups, type PhoneListed } from '../src/renderer/src/lib/phone-groups'

const view = (id: string): ConversationRowView => ({
  id,
  facets: null,
  head: 'plain',
  plateLabel: id,
  title: id,
  status: {},
})
const listed = (id: string, identity: string, waiting = false): PhoneListed => ({
  view: view(id),
  identity,
  waiting,
})

it("groups the list as the rail does: Starred, BroBot's, Needs you, Recent", () => {
  const groups = phoneGroups(
    [
      listed('a', 'brobot'),
      listed('b', 'ada', true),
      listed('c', 'ada'),
      listed('d', 'brobot', true),
    ],
    [view('s')],
    'BroBot',
  )
  expect(groups.map((g) => [g.key, g.heading, g.rows.map((r) => r.id)])).toEqual([
    ['starred', 'Starred', ['s']],
    ['brobot', 'BroBot', ['a', 'd']],
    ['needs-you', 'Needs you', ['b']],
    ['recent', 'Recent', ['c']],
  ])
})

it('leaves out an empty group, and keeps BroBot only beside a starred one', () => {
  expect(phoneGroups([listed('c', 'ada')], [], 'BroBot').map((g) => g.key)).toEqual(['recent'])
  expect(phoneGroups([listed('c', 'ada')], [view('s')], 'BroBot').map((g) => g.key)).toEqual([
    'starred',
    'brobot',
    'recent',
  ])
})
