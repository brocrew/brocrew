import { expect, it } from 'vitest'
import { ownWaitSaid } from '../src/renderer/src/lib/conversation-list'
import { numberCalled, theConversationCalled } from '../src/shared/piece-called'

/** Where there is little room, a conversation is said by its number, or by its agent without one. */

it.each([
  [{ label: 'W1.2', title: 'Build the pages' }, 'W1.2'],
  [{ label: 'W1.2', title: 'Menu (the owner of nothing) · part 2' }, 'W1.2'],
  [{ label: 'W4.1430.195.2347', title: 'Header', more: 2 }, 'W4.1430.195.2347'],
  [null, 'Ada'],
])('says %o as %s', (named, said) => {
  expect(numberCalled(theConversationCalled('Ada', named))).toBe(said)
})

const own = (on: object, agentName = 'Ada') =>
  ownWaitSaid({
    state: { is: 'idle' },
    waitingOnPurpose: { label: 'W1.3', status: 'Two reviews are open.', on, agentName },
  } as never)

it('a holder’s own wait on a piece says the agent in the panel and the number in the header', () => {
  expect(own({ kind: 'agent', piece: 'work_1', label: 'W1.2' })).toMatchObject({
    word: 'waiting on Ada',
    brief: 'waiting on W1.2',
  })
})

it('a holder’s own wait on an answer says whose it is in both, for a question has no number', () => {
  expect(own({ kind: 'agent', request: 'req_1' })).toMatchObject({
    word: 'waiting on Ada',
    brief: 'waiting on Ada',
  })
})
