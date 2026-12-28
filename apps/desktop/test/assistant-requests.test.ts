import { expect, it } from 'vitest'
import { assistantRequest } from '../src/renderer/src/lib/assistant-requests'

const NAMES = ['Nora', 'Anne', 'Anne Marie', 'Zübeyr', 'نور']

it.each([
  'Who needs me?',
  'who needs me',
  'Who’s waiting for me?',
  ' What needs me now ',
  'WHO NEEDS ME!',
])('reads “%s” as asking who waits', (text) =>
  expect(assistantRequest(text, NAMES)).toEqual({ is: 'who-needs-me' }),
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
  expect(assistantRequest(text, NAMES)).toEqual({ is: 'open', number }),
)

it.each(['', 'Open', 'Open 0', 'Open the door', 'Approve the second', 'Don’t stop Nora'])(
  'does not guess at “%s”',
  (text) => expect(assistantRequest(text, NAMES)).toBeNull(),
)

it.each([
  ['Stop Nora', { is: 'stop', name: 'Nora' }],
  ['stop nora.', { is: 'stop', name: 'Nora' }],
  ['Stop Nora now, please', { is: 'stop', name: 'Nora' }],
  ['Stop zubeyr', { is: 'stop', name: 'Zübeyr' }],
  ['Stop Nara', { is: 'stop', name: 'Nara' }],
  ['Stop', { is: 'stop-whom' }],
  ['Stop!', { is: 'stop-whom' }],
  ['Stop everybody', { is: 'stop-everyone' }],
  ['Stop the second', { is: 'stop-number', number: 2 }],
  ['Stop Nora when he’s done', { is: 'stop-later', name: 'Nora' }],
  ['Stop Nora and Anne', { is: 'stop-later', name: 'Nora' }],
  ['The second', { is: 'pick', number: 2 }],
  ['Settings.', { is: 'settings' }],
])('reads “%s”', (text, request) => expect(assistantRequest(text, NAMES)).toEqual(request))

it.each([
  ['Tell Nora we take the canal one', 'Nora', 'we take the canal one'],
  ['Tell Nora to stop ordering', 'Nora', 'to stop ordering'],
  ['tell nora, Yes — “À demain”, 3 × 4!', 'Nora', 'Yes — “À demain”, 3 × 4!'],
  ['Tell Anne Marie: hello', 'Anne Marie', 'hello'],
  ['Tell Anne  two  spaces\nand a line', 'Anne', 'two  spaces\nand a line'],
  ['Tell نور نأخذ القناة', 'نور', 'نأخذ القناة'],
])('keeps the words of “%s” as they were written', (text, name, words) =>
  expect(assistantRequest(text, NAMES)).toEqual({ is: 'tell', name, words }),
)

it.each([
  ['Answer: yes, take Martin', 'yes, take Martin'],
  ['Answer yes', 'yes'],
  ['answer : Ça va', 'Ça va'],
])('keeps the answer in “%s”', (text, words) =>
  expect(assistantRequest(text, NAMES)).toEqual({ is: 'answer', words }),
)
