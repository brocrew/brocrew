import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import type { ConnectionKindView, ConnectionView } from '../../src/shared/connection-views'
import { connectionKindsOf } from '../../src/renderer/src/lib/connection-kinds'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { localKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle } from './connections-card.fixture'

connectionsCardCleanUp()
afterEach(() => railFacts().update({ runningConversations: null }))

const LOCAL: ConnectionView = {
  id: 'codex:fictional-local',
  provider: 'codex',
  kind: 'codex-local',
  name: 'Bakery model',
  status: { state: 'unknown', reason: 'Not checked.' },
}
const RECORD: ProviderConnection = {
  id: LOCAL.id,
  provider: 'codex',
  name: LOCAL.name,
  authMethod: 'none',
  credentialSource: 'none',
  enabled: true,
}

/** A page whose one connection takes an address and neither a key nor a sign-in. */
function localPage(kinds: readonly ConnectionKindView[] = [localKindFixture('codex')]) {
  providersBridge()
  const checks = vi.fn(
    async () => ({ state: 'usable', login: 'account', expiresAt: null }) as const,
  )
  const keyAsked = vi.fn(window.api.runtime.apiKeyStatus)
  const removed = vi.fn(async () => undefined)
  Object.assign(window.api.runtime, {
    connectionKinds: async () => kinds,
    connectionViews: async () => [LOCAL],
    providerConnections: async () => [RECORD],
    checkProviderAuth: checks,
    apiKeyStatus: keyAsked,
    removeProviderConnection: removed,
    onProvidersChanged: () => () => {},
  })
  const m = mountConnections(
    'codex',
    { signInAuth: { state: 'absent', reason: 'No login.' } },
    { 'sign-in': () => h('button', { 'data-cy': 'mac-sign-in' }) },
  )
  return { m, checks, keyAsked, removed }
}

const said = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim()

it('reads its own check, and offers no key and no sign-in', async () => {
  const { m, checks, keyAsked } = localPage()
  await settle()

  expect(said(m.q('connection-status'))).toBe('Ready')
  expect(checks).toHaveBeenCalledWith(expect.objectContaining({ connectionId: LOCAL.id }))
  expect(keyAsked).not.toHaveBeenCalled()
  const pane = m.q('provider-connection')
  expect(pane.querySelector('[data-cy=server-check]')).not.toBeNull()
  expect(pane.querySelector('[data-cy=connection-edit]')).not.toBeNull()
  expect(pane.querySelector('[data-cy=provider-key]')).toBeNull()
  expect(pane.querySelector('[data-cy=mac-sign-in]')).toBeNull()
  expect(said(pane.querySelector('.facts'))).toBe('KindLocal model')
})

it('is removed as a connection, not as a server', async () => {
  const { m, removed } = localPage()
  await settle()

  m.q('server-remove').click()
  await settle()
  expect(said(m.q('server-remove-confirmation').querySelector('p'))).toBe('Remove this connection?')
  m.q('server-remove-confirm').click()
  await settle()
  expect(removed).toHaveBeenCalledWith({ provider: 'codex', connectionId: LOCAL.id })
})

it('says it has no usage to show', async () => {
  const { m } = localPage()
  // A connection's usage line is said once the running conversations are read.
  railFacts().update({ runningConversations: [] })
  await settle()

  expect(said(m.q('connection-usage'))).toBe('No usage to show')
})

it('promises no local address later where a kind takes one', async () => {
  const { m } = localPage()
  await settle()

  m.q('connection-add').click()
  await settle()
  const items = [...m.q('connection-add').parentElement!.querySelectorAll('[role=menuitem]')]
  expect(items.map((item) => said(item))).toEqual(['Local model'])
})

it('takes the program sign-in from what a kind offers, not from its having no key', async () => {
  const kind: ConnectionKindView = { ...localKindFixture('codex'), connectionId: 'codex:sign-in' }
  const kinds = connectionKindsOf({ connectionKinds: async () => [kind] })
  await kinds.read('codex')

  expect(kinds.builtIn('codex', 'sign-in')).toBeUndefined()
  expect(kinds.signsIn('codex', 'codex:sign-in')).toBe(false)
})
