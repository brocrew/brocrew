import { expect, it, vi } from 'vitest'
import type { ConnectionView } from '../src/shared/connection-views'
import { connectionSaid, theConnectionsSaid } from '../src/main/runtime/connections-said'
import { StartChoices } from '../src/main/runtime/host-split/start-choices'

const connections: readonly ConnectionView[] = [
  {
    id: 'fern',
    name: 'Fern (team)',
    provider: 'claude',
    kind: 'fictional',
    status: { state: 'unknown', reason: 'Not checked.' },
  },
  {
    id: 'moss',
    name: 'Moss key',
    provider: 'codex',
    kind: 'fictional',
    status: { state: 'absent', reason: 'No key.' },
  },
  {
    id: 'reed',
    name: 'Reed key',
    provider: 'codex',
    kind: 'fictional',
    status: { state: 'stale', reason: 'Key refused.' },
  },
  {
    id: 'pine',
    name: 'Pine key',
    provider: 'claude',
    kind: 'fictional',
    status: { state: 'usable', expiresAt: null },
  },
]

const choices = new StartChoices(
  () => {
    throw new Error('The explicit connection list needs no host dependencies.')
  },
  {
    modelCatalogues: vi.fn(),
    runsNow: vi.fn(),
    theProviderOfConversation: vi.fn(),
    profileOf: vi.fn(),
    theConnectionNamed: vi.fn(),
  },
)

it('lists connections with exactly the existing punctuation and attention notes', () => {
  expect(theConnectionsSaid(connections)).toBe(
    ' Connections you can use: Fern (team) (fern, Claude); Moss key (moss, Codex, needs attention); Reed key (reed, Codex, needs attention); Pine key (pine, Claude).',
  )
})

it('lists start choices with exactly the existing labels and no attention notes', () => {
  expect(choices.connectionChoices(connections)).toEqual([
    'Fern (team) (fern, Claude)',
    'Moss key (moss, Codex)',
    'Reed key (reed, Codex)',
    'Pine key (pine, Claude)',
  ])
})

it('says nothing when either list is empty', () => {
  expect(theConnectionsSaid([])).toBe('')
  expect(choices.connectionChoices([])).toEqual([])
})

it('builds the common label with an optional attention note', () => {
  const one = { id: 'fern', name: 'Fern (team)', provider: 'claude' as const }
  expect(connectionSaid(one)).toBe('Fern (team) (fern, Claude)')
  expect(connectionSaid(one, true)).toBe('Fern (team) (fern, Claude, needs attention)')
})
