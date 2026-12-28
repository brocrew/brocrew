import { expect, it } from 'vitest'
import { assistantRequest } from '../src/renderer/src/lib/assistant-requests'

it.each([
  'Who needs me?',
  'who needs me',
  'Who’s waiting for me?',
  ' What needs me now ',
  'WHO NEEDS ME!',
])('reads “%s” as asking who waits', (text) =>
  expect(assistantRequest(text)).toEqual({ is: 'who-needs-me' }),
)

it.each([
  ['Open the second', 2],
  ['open 2', 2],
  ['Open the first one, please.', 1],
  ['open number 3', 3],
  ['Open the tenth', 10],
  ['Open the 2nd.', 2],
  ['Open number two', 2],
] as const)('reads “%s” as opening number %i', (text, number) =>
  expect(assistantRequest(text)).toEqual({ is: 'open', number }),
)

it.each(['', 'Open', 'Open 0', 'Open the door', 'Approve the second', 'Tell Ada who needs me'])(
  'does not guess at “%s”',
  (text) => expect(assistantRequest(text)).toBeNull(),
)
