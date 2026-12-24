import { expect, it, vi } from 'vitest'
import type { ConnectionView } from '../src/shared/connection-views'
import {
  connectionsSaid,
  theConnectionsSaid,
  type ConnectionForAgents,
} from '../src/main/runtime/connections-said'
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

let listed: readonly ConnectionView[] = []
const choices = new StartChoices(
  () => {
    throw new Error('The list of connections needs no host dependencies.')
  },
  {
    connectionsForAgents: () => listed,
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

it('lists start choices in the same words', () => {
  listed = connections
  expect(choices.connectionChoices()).toEqual([
    'Fern (team) (fern, Claude)',
    'Moss key (moss, Codex, needs attention)',
    'Reed key (reed, Codex, needs attention)',
    'Pine key (pine, Claude)',
  ])
})

it('says nothing when either list is empty', () => {
  listed = []
  expect(theConnectionsSaid([])).toBe('')
  expect(choices.connectionChoices()).toEqual([])
})

const [here] = connections
const onABox = (id: string, more: Partial<ConnectionForAgents> = {}): ConnectionForAgents => ({
  ...here!,
  id,
  name: id,
  host: `${id}.example`,
  ...more,
})

it('says where each connection is once one is on a server, and which cannot be reached', () => {
  expect(
    connectionsSaid([here!, onABox('mill'), onABox('barn', { cannotBeReached: true })]),
  ).toEqual([
    'Fern (team) (fern, Claude, on this computer)',
    'mill (mill, Claude, on server mill.example)',
    "barn (barn, Claude, on server barn.example, can't be reached)",
  ])
})

it('says which connection the reader runs on, wherever that is', () => {
  const [ownHere] = connectionsSaid([{ ...here!, isTheReaders: true }, onABox('mill')])
  expect(ownHere).toBe('Fern (team) (fern, Claude, on this computer, you run on it)')
  const [, ownThere] = connectionsSaid([here!, onABox('mill', { isTheReaders: true })])
  expect(ownThere).toBe('mill (mill, Claude, on server mill.example, you run on it)')
})
