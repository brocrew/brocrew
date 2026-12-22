import { expect, it, vi } from 'vitest'
import { endpointKindFixture, localKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle } from './connections-card.fixture'

connectionsCardCleanUp()

const ADDRESS = 'http://127.0.0.1:11434/v1'

// A file of its own: the window reads a provider's kinds once.
it('saves the address its kind starts with, with nothing typed', async () => {
  providersBridge()
  const local = localKindFixture('codex')
  const fields = local.fields.map((field) => ({ ...field, initial: ADDRESS }))
  const added = vi.fn(async () => ({ connection: { id: 'codex:fictional' } }))
  Object.assign(window.api.runtime, {
    connectionKinds: async () => [{ ...local, fields }, endpointKindFixture('codex')],
    connectionViews: async () => [],
    providerConnections: async () => [],
    addProviderConnection: added,
    onProvidersChanged: () => () => {},
  })
  const view = mountConnections('codex', { signInAuth: { state: 'absent', reason: 'No login.' } })
  const inSheet = <T extends Element = HTMLElement>(cy: string) =>
    document
      .querySelector('[data-cy=connection-key-sheet]')!
      .querySelector<T & Element>(`[data-cy=${cy}]`)!
  await settle()
  view.q('connection-add-codex-local').click()
  await settle()
  expect(inSheet<HTMLInputElement>('connection-field-baseUrl').value).toBe(ADDRESS)
  inSheet('connection-key-save').click()
  await settle()
  expect(added).toHaveBeenCalledWith(expect.objectContaining({ fields: { baseUrl: ADDRESS } }))

  view.q('connection-add-api-key').click()
  await settle()
  expect(inSheet<HTMLInputElement>('connection-field-baseUrl').value).toBe('')
  expect(inSheet<HTMLInputElement>('provider-key-input').value).toBe('')
})
