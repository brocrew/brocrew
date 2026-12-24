import { expect, it } from 'vitest'
import { OpencodeNormalizer } from '../src/opencode/normalize'

/** What OpenCode reports before each new try of a request. */
const triesAgain = (error: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  sessionUpdate: 'session_info_update',
  _meta: {
    'opencode/retry': { attempt: 2, nextRetryAt: '2026-12-24T18:30:00.000Z', error },
    ...more,
  },
})
const UNREACHED = { type: 'provider.connection', message: 'Unable to connect to the server' }

it('says that a request got no answer and is tried again', () => {
  expect(new OpencodeNormalizer([]).apply(triesAgain(UNREACHED))).toEqual([
    { type: 'error', message: UNREACHED.message, fatal: false, unanswered: { attempt: 2 } },
  ])
})

it.each([
  ['a server that answered with a failure', triesAgain({ ...UNREACHED, status: 500 })],
  ['a sub-agent', triesAgain(UNREACHED, { 'opencode/child-session': { id: 'ses_2' } })],
  ['a try that began', { sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': null } }],
  ['a new title', { sessionUpdate: 'session_info_update', title: 'Bread' }],
])('says nothing of the kind for %s', (_, update) => {
  expect(new OpencodeNormalizer([]).apply(update)).toEqual([])
})
