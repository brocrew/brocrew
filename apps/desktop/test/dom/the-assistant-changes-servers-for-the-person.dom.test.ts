import { disposeRuntimeScreenFixture, installRuntimeScreenFixture } from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { ConnectionView } from '../../src/shared/connection-views'
import type { AuthState } from '../../src/shared/runtime-ipc'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { askedScreen, change, onAskedOfWindow, refused } from './asked-screen.fixture'
import { windowCleanup } from './harness'
import { settleFrames as settle } from './settle-dom'

const aConnection = (
  provider: Provider,
  kind: string,
  name: string,
  over: Partial<ConnectionView> = {},
): ConnectionView => ({
  id: `${provider}:${name}`,
  provider,
  kind: `${provider}-${kind}`,
  name,
  status: { state: 'unknown', reason: 'Not checked yet.' },
  ...over,
})
const aServer = (provider: Provider, name: string, host: string) =>
  aConnection(provider, 'server', name, { host })

const programs = (claude: 'tested' | 'missing') => ({
  claude: { version: null, reason: 'Not read.', program: { standing: claude } },
  codex: { version: null, reason: 'Not read.', program: { standing: 'tested' } },
})

let rows: ConnectionView[]
let answer: AuthState
let servers = 0
const doors = {
  connectionViews: vi.fn(async (provider: Provider) =>
    rows.filter((row) => row.provider === provider),
  ),
  connectionKinds: vi.fn(async (provider: Provider) => [
    ...connectionKindFixtures(provider),
    serverKindFixture(provider),
  ]),
  checkProviderAuth: vi.fn(async (): Promise<AuthState> => answer),
  addServerConnection: vi.fn(
    async ({ provider, name, host }: { provider: Provider; name: string; host: string }) => {
      const added = { ...aServer(provider, name, host), id: `added-${String(++servers)}` }
      rows = [...rows, added]
      return added
    },
  ),
  updateProviderConnection: vi.fn(async ({ name }: { name: string }) => ({ name })),
  removeProviderConnection: vi.fn(async () => {}),
  providerVersions: vi.fn(async () => programs('tested')),
}

beforeEach(() => {
  installRuntimeScreenFixture()
  rows = [
    aConnection('claude', 'subscription', 'Subscription'),
    aConnection('codex', 'subscription', 'Subscription', { description: 'For the garden' }),
    aConnection('codex', 'api-key', 'Orchard key'),
    aServer('codex', 'Build box', 'build-box'),
  ]
  answer = { state: 'usable', login: 'account', expiresAt: null }
  for (const door of Object.values(doors)) door.mockClear()
  doors.providerVersions.mockResolvedValue(programs('tested'))
  Object.assign(window.api.runtime, doors)
  window.api = {
    ...window.api,
    onAskedOfWindow,
  }
})
const cleanUp = windowCleanup()
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await cleanUp()
})

it('adds a server as its form does, and says it is ready once its first check has', async () => {
  await askedScreen()
  await expect(
    change('add-server', { target: 'fern@garden', name: 'Garden', provider: 'codex' }),
  ).resolves.toEqual({ done: true, says: 'Garden is added to Codex and ready.' })
  expect(doors.addServerConnection.mock.calls).toEqual([
    [{ provider: 'codex', name: 'Garden', host: 'fern@garden' }],
  ])
  expect(doors.checkProviderAuth).toHaveBeenCalledWith(
    expect.objectContaining({ provider: 'codex', connectionId: `added-${String(servers)}` }),
  )
  // Without a name it gets the one its form offers.
  await change('add-server', { target: 'shed', provider: 'codex' })
  await change('add-server', { target: 'barn', provider: 'codex' })
  expect(doors.addServerConnection.mock.calls.slice(1).map(([{ name }]) => name)).toEqual([
    'Remote server',
    'Remote server 2',
  ])
})

it.each([
  [
    {
      state: 'unknown',
      server: 'cannot-connect',
      linkFailed: true,
      reason: 'ssh: connect to host shed port 22: Connection refused',
      hint: 'Is it switched on?',
    },
    "Can't connect to Shed. Is it switched on?\nssh: connect to host shed port 22: Connection refused",
  ],
  [
    {
      state: 'absent',
      server: 'not-signed-in',
      reason: 'Not signed in on the server.',
      command: "ssh -t shed 'codex login --device-auth'",
    },
    "Not signed in on the server.\nFor the person to run in a terminal, as Providers shows too: ssh -t shed 'codex login --device-auth'",
  ],
  [
    { state: 'unknown', reason: 'a fictional reason' },
    "Couldn't check the server. Try again.\na fictional reason",
  ],
] as const)('never says a server is ready that is not: %o', async (said, why) => {
  answer = said
  await askedScreen()
  await expect(
    change('add-server', { target: 'shed', name: 'Shed', provider: 'codex' }),
  ).resolves.toEqual({
    done: true,
    says: `Shed is added to Codex, but it is not ready yet.\n${why}`,
  })
})

it('takes nothing from before for a server that is added again', async () => {
  await askedScreen()
  const again = aServer('codex', 'Shed', 'shed')
  doors.addServerConnection.mockResolvedValueOnce(again).mockResolvedValueOnce(again)
  const add = () => change('add-server', { target: 'shed', name: 'Shed', provider: 'codex' })
  await expect(add()).resolves.toEqual({ done: true, says: 'Shed is added to Codex and ready.' })
  answer = { state: 'unknown', reason: 'a fictional reason', timedOut: true }
  await expect(add()).resolves.toEqual({
    done: true,
    says: expect.stringContaining('it is not ready yet'),
  })
})

it('says a server added again is ready while the open page checks it too', async () => {
  const told = new Set<Parameters<typeof window.api.runtime.onProvidersChanged>[0]>()
  window.api.runtime.onProvidersChanged = (listener) => {
    told.add(listener)
    return () => told.delete(listener)
  }
  const listed = (next: ConnectionView[]) => {
    rows = next
    for (const listener of told) listener({ what: 'connections', provider: 'codex' })
  }
  const box = rows.at(-1)!
  const without = rows.slice(0, -1)
  await askedScreen()
  await change('add-key-connection', { provider: 'codex' })
  await settle()
  await change('remove-server', { target: 'Build box' })
  listed(without)
  await settle()

  const answers: ((said: AuthState) => void)[] = []
  doors.checkProviderAuth.mockImplementation(() => new Promise((next) => answers.push(next)))
  doors.addServerConnection.mockResolvedValueOnce(box)
  const added = change('add-server', { target: 'build-box', provider: 'codex' })
  await expect.poll(() => answers.length).toBe(1)
  listed([...without, box])
  await expect.poll(() => answers.length).toBe(2)
  answers[0]!(answer)
  await expect(added).resolves.toEqual({
    done: true,
    says: 'Build box is added to Codex and ready.',
  })
  answers[1]!(answer)
  doors.checkProviderAuth.mockImplementation(async () => answer)
})

it('adds nothing without a provider, and passes on why it was not added', async () => {
  await askedScreen()
  await expect(change('add-server', { target: 'shed' })).resolves.toEqual(
    refused('Say which provider: Claude, Codex'),
  )
  expect(doors.addServerConnection).not.toHaveBeenCalled()
  doors.addServerConnection.mockRejectedValueOnce(new Error('a fictional reason'))
  await expect(change('add-server', { target: 'shed', provider: 'codex' })).resolves.toEqual(
    refused('a fictional reason'),
  )
})

it('renames the one connection meant, and keeps its description', async () => {
  await askedScreen()
  await expect(
    change('rename-connection', { target: 'Subscription', name: 'Garden' }),
  ).resolves.toEqual(refused('Subscription (Claude), Subscription (Codex)'))
  await expect(change('rename-connection', { target: 'Shed', name: 'Garden' })).resolves.toEqual(
    refused('Build box (Codex, build-box)'),
  )
  expect(doors.updateProviderConnection).not.toHaveBeenCalled()
  await expect(
    change('rename-connection', { target: 'subscription', name: 'Garden', provider: 'codex' }),
  ).resolves.toEqual({ done: true, says: 'Subscription (Codex) is now called Garden.' })
  expect(doors.updateProviderConnection.mock.calls).toEqual([
    [
      {
        provider: 'codex',
        connectionId: 'codex:Subscription',
        name: 'Garden',
        description: 'For the garden',
      },
    ],
  ])
  doors.updateProviderConnection.mockRejectedValueOnce(new Error('a fictional reason'))
  await expect(
    change('rename-connection', { target: 'build-box', name: 'Orchard key' }),
  ).resolves.toEqual(refused('a fictional reason'))
})

it('removes a server, and never a connection with a key', async () => {
  await askedScreen()
  await expect(change('remove-server', { target: 'Orchard key' })).resolves.toEqual(
    refused('Orchard key (Codex) is not a server. The person changes it in Providers.'),
  )
  expect(doors.removeProviderConnection).not.toHaveBeenCalled()
  await expect(change('remove-server', { target: 'Build box' })).resolves.toEqual({
    done: true,
    says: 'Build box is removed from Codex. Its conversations stop until a server is added there again with the same address: build-box.',
  })
  expect(doors.removeProviderConnection.mock.calls).toEqual([
    [{ provider: 'codex', connectionId: 'codex:Build box' }],
  ])
  doors.removeProviderConnection.mockRejectedValueOnce(new Error('a fictional reason'))
  await expect(change('remove-server', { target: 'build-box' })).resolves.toEqual(
    refused('a fictional reason'),
  )
})

it.each([
  ['Café box', 'cafe box'],
  ['Cafe box', 'CAFÉ BOX'],
])('finds the server %s when the person says %s', async (name, said) => {
  rows = [...rows, aServer('codex', name, 'cafe-host')]
  await askedScreen()
  await expect(change('remove-server', { target: said })).resolves.toMatchObject({ done: true })
  expect(doors.removeProviderConnection.mock.calls).toEqual([
    [{ provider: 'codex', connectionId: `codex:${name}` }],
  ])
})

it('opens the empty form for a key at the provider meant, and saves nothing', async () => {
  const m = await askedScreen()
  await expect(change('add-key-connection', { provider: 'codex' })).resolves.toEqual({
    done: true,
    says: 'The form for a Codex key is open. The person types the key there and saves it.',
  })
  await settle()
  const field = m.host.ownerDocument.querySelector<HTMLInputElement>(
    '[data-cy="connection-key-sheet"] [data-cy="provider-key-input"]',
  )!
  expect(field.value).toBe('')
  expect(field.getAttribute('aria-label')).toBe('Codex API key')
  expect(
    m
      .all('provider-card')
      .filter((card) => card.checkVisibility())
      .map((card) => card.getAttribute('data-provider')),
  ).toEqual(['codex'])
})

it('opens no form for a key where the program is not on this computer', async () => {
  const m = await askedScreen()
  doors.providerVersions.mockResolvedValue(programs('missing'))
  await expect(change('add-key-connection', { provider: 'claude' })).resolves.toEqual(
    refused('Claude is not installed on this computer.'),
  )
  expect(m.all('providers-screen')).toEqual([])
})
