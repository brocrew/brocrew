import { expect, it } from 'vitest'
import type { ConnectionView } from '../../src/shared/connection-views'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle } from './connections-card.fixture'

connectionsCardCleanUp()

const SERVER = 'claude:fictional-server'

/** Claude Code is not installed on this computer, so nothing of it is signed in here. */
const notHere = { missing: true, signInAuth: null, installName: 'Claude Code' }

function connections(listed: readonly ConnectionView[]): void {
  providersBridge()
  Object.assign(window.api.runtime, {
    connectionKinds: async () => [
      ...connectionKindFixtures('claude'),
      serverKindFixture('claude', true),
    ],
    connectionViews: async () => listed,
    onProvidersChanged: () => () => {},
  })
}

const disabled = (element: Element) => (element as HTMLButtonElement).disabled

it('offers a server, and only a server, while the program is not on this computer', async () => {
  connections([])
  const m = mountConnections('claude', notHere)
  await settle()
  expect(m.q('connections-empty').textContent).toContain(
    'Install Claude Code first, then add a connection.',
  )
  expect(disabled(m.q('connection-add-claude-server'))).toBe(false)
  expect(disabled(m.q('connection-add-sign-in'))).toBe(true)
  expect(disabled(m.q('connection-add-api-key'))).toBe(true)
})

it('shows a server connection, and adds another, while the program is not on this computer', async () => {
  connections([
    {
      id: SERVER,
      provider: 'claude',
      kind: 'claude-server',
      name: 'Build box',
      host: 'build-box',
      status: { state: 'usable', expiresAt: null },
    },
    {
      id: 'claude:sign-in',
      provider: 'claude',
      kind: 'claude-subscription',
      name: 'Subscription',
      status: { state: 'usable', expiresAt: null },
    },
  ])
  const m = mountConnections('claude', notHere)
  await settle()
  expect(m.all('connection-row').map((row) => row.textContent)).toEqual([
    expect.stringContaining('Build box'),
  ])
  expect(
    m.host.querySelector(`[data-cy="provider-connection"][data-connection="${SERVER}"]`),
  ).not.toBeNull()
  expect(disabled(m.q('connection-add'))).toBe(false)
  m.q('connection-add').click()
  await settle()
  expect(disabled(m.q('connection-add-claude-server'))).toBe(false)
  expect(disabled(m.q('connection-add-sign-in'))).toBe(true)
  expect(disabled(m.q('connection-add-api-key'))).toBe(true)
})
