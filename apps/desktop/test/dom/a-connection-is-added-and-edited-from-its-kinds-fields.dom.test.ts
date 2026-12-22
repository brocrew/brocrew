import { expect, it, vi } from 'vitest'
import type { ConnectionView } from '../../src/shared/connection-views'
import { endpointKindFixture, localKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle, type } from './connections-card.fixture'

connectionsCardCleanUp()

const ADDRESS = 'http://localhost:11434/v1'

/** A page whose kinds take an address, with or without a key. The window reads kinds once. */
function addressPage(listed: ConnectionView[] = [], initial?: string) {
  providersBridge()
  let views = listed
  const added = vi.fn(
    async (input: { kindId: string; name: string; fields: Record<string, string> }) => {
      const id = `codex:fictional-${input.kindId}`
      const view: ConnectionView = {
        id,
        provider: 'codex',
        kind: input.kindId,
        name: input.name,
        fields: { baseUrl: input.fields.baseUrl! },
        status: { state: 'unknown', reason: 'Not checked.' },
      }
      views = [...views, view]
      return { connection: { id } }
    },
  )
  const updated = vi.fn(
    async (input: { connectionId: string; name: string; fields?: { baseUrl?: string } }) => {
      const view = views.find((one) => one.id === input.connectionId)!
      return {
        id: view.id,
        name: input.name,
        description: null,
        baseUrl: input.fields?.baseUrl ?? view.fields?.baseUrl,
      }
    },
  )
  const checks = vi.fn(
    async () => ({ state: 'usable', login: 'account', expiresAt: null }) as const,
  )
  const keyChecks = vi.fn(window.api.runtime.checkApiKey)
  Object.assign(window.api.runtime, {
    connectionKinds: async () => {
      const local = localKindFixture('codex')
      const fields = local.fields.map((field) => ({ ...field, ...(initial && { initial }) }))
      return [{ ...local, fields }, endpointKindFixture('codex')]
    },
    connectionViews: async () => views,
    providerConnections: async () => [],
    addProviderConnection: added,
    updateProviderConnection: updated,
    checkProviderAuth: checks,
    checkApiKey: keyChecks,
    onProvidersChanged: () => () => {},
  })
  const m = mountConnections('codex', { signInAuth: { state: 'absent', reason: 'No login.' } })
  return { m, added, updated, checks, keyChecks }
}

const said = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim()
const sheet = () => document.querySelector('[data-cy=connection-key-sheet]')
const inSheet = <T extends Element = HTMLElement>(cy: string) =>
  sheet()!.querySelector<T & Element>(`[data-cy=${cy}]`)!
const labels = () => [...sheet()!.querySelectorAll('label')].map((label) => said(label))

it('adds an address with no key', async () => {
  const { m, added, keyChecks } = addressPage()
  await settle()
  expect(said(m.q('connection-add-codex-local'))).toBe('+ Local model')

  m.q('connection-add-codex-local').click()
  await settle()
  expect(labels()).toEqual(['Name', 'Address'])
  type(inSheet('connection-field-baseUrl'), ADDRESS)
  await settle()
  expect(said(inSheet('connection-key-save'))).toBe('Save')
  inSheet('connection-key-save').click()
  await settle()

  expect(added).toHaveBeenCalledWith({
    provider: 'codex',
    kindId: 'codex-local',
    name: 'Local model',
    fields: { baseUrl: ADDRESS },
  })
  expect(sheet()).toBeNull()
  expect(keyChecks).not.toHaveBeenCalled()
  expect(said(m.q('connection-status'))).toBe('Ready')
  expect(said(m.q('provider-connection').querySelector('.facts'))).toBe(
    `KindLocal modelAddress${ADDRESS}`,
  )
  expect(said(m.q('connection-row').querySelector('.meta'))).toBe(`Local model · ${ADDRESS}`)
})

it('saves the address its kind starts with, with nothing typed', async () => {
  const { m, added } = addressPage([], ADDRESS)
  await settle()
  m.q('connection-add-codex-local').click()
  await settle()
  expect(inSheet<HTMLInputElement>('connection-field-baseUrl').value).toBe(ADDRESS)
  inSheet('connection-key-save').click()
  await settle()
  expect(added).toHaveBeenCalledWith(expect.objectContaining({ fields: { baseUrl: ADDRESS } }))

  m.q('connection-add-api-key').click()
  await settle()
  expect(inSheet<HTMLInputElement>('connection-field-baseUrl').value).toBe('')
  expect(inSheet<HTMLInputElement>('provider-key-input').value).toBe('')
})

it('adds an address with its own key, and checks that key', async () => {
  const { m, added, keyChecks } = addressPage()
  await settle()

  m.q('connection-add-api-key').click()
  await settle()
  expect(labels()).toEqual(['Name', 'Address', 'API key'])
  type(inSheet('connection-field-baseUrl'), 'https://models.fictional.test/v1')
  type(inSheet('provider-key-input'), 'fictional-key-not-real')
  await settle()
  inSheet('connection-key-save').click()
  await settle()

  expect(added).toHaveBeenCalledWith({
    provider: 'codex',
    kindId: 'codex-endpoint',
    name: 'Own key',
    fields: { baseUrl: 'https://models.fictional.test/v1', key: 'fictional-key-not-real' },
  })
  expect(keyChecks).toHaveBeenCalledWith({
    provider: 'codex',
    connectionId: 'codex:fictional-codex-endpoint',
  })
})

const SAVED: ConnectionView = {
  id: 'codex:fictional-saved',
  provider: 'codex',
  kind: 'codex-local',
  name: 'Bakery model',
  fields: { baseUrl: ADDRESS },
  status: { state: 'unknown', reason: 'Not checked.' },
}

it('changes a saved address where the name is changed, and checks it again', async () => {
  const { m, updated, checks } = addressPage([SAVED])
  await settle()
  const before = checks.mock.calls.length

  expect(said(m.q('connection-edit'))).toBe('Edit')
  m.q('connection-edit').click()
  await settle()
  const field = document.querySelector<HTMLInputElement>(
    '[data-cy=connection-editor] [data-cy=connection-field-baseUrl]',
  )!
  expect(field.value).toBe(ADDRESS)
  type(field, 'http://localhost:1234/v1')
  await settle()
  document.querySelector<HTMLButtonElement>('[data-cy=connection-save]')!.click()
  await settle()

  expect(updated).toHaveBeenCalledWith(
    expect.objectContaining({ fields: { baseUrl: 'http://localhost:1234/v1' } }),
  )
  expect(said(m.q('connection-row').querySelector('.meta'))).toBe(
    'Local model · http://localhost:1234/v1',
  )
  expect(checks.mock.calls.length).toBe(before + 1)
})

it('checks the key again where its address changed', async () => {
  const { m, keyChecks } = addressPage([
    { ...SAVED, id: 'codex:fictional-keyed', kind: 'codex-endpoint', name: 'Corner endpoint' },
  ])
  await settle()

  m.q('connection-edit').click()
  await settle()
  type(
    document.querySelector('[data-cy=connection-editor] [data-cy=connection-field-baseUrl]')!,
    'https://models.fictional.test/v2',
  )
  await settle()
  document.querySelector<HTMLButtonElement>('[data-cy=connection-save]')!.click()
  await settle()

  expect(keyChecks).toHaveBeenCalledWith({
    provider: 'codex',
    connectionId: 'codex:fictional-keyed',
  })
})

it("replaces a key in the field its kind names, with that field's words", async () => {
  const { m } = addressPage([
    { ...SAVED, id: 'codex:fictional-replaced', kind: 'codex-endpoint', name: 'Side endpoint' },
  ])
  await settle()

  m.q('provider-key-replace').click()
  await settle()
  expect(labels()).toEqual(['API key'])
  expect(inSheet<HTMLInputElement>('provider-key-input').placeholder).toBe('Paste the API key')
})

it('checks no key once the list is gone while the add is saving', async () => {
  const { m, added, keyChecks } = addressPage()
  await settle()
  let finish: () => void = () => {}
  const held = new Promise<void>((done) => (finish = done))
  const answer = added.getMockImplementation()!
  added.mockImplementation(async (input) => {
    await held
    return answer(input)
  })

  m.q('connection-add-api-key').click()
  await settle()
  type(inSheet('connection-field-baseUrl'), ADDRESS)
  type(inSheet('provider-key-input'), 'fictional-key-not-real')
  await settle()
  inSheet('connection-key-save').click()
  await settle()
  m.unmount()
  const warned = vi.spyOn(console, 'warn')
  finish()
  await settle()

  expect(added).toHaveBeenCalled()
  expect(keyChecks).not.toHaveBeenCalled()
  // Nothing of the gone list is asked for the new connection.
  expect(warned).not.toHaveBeenCalled()
})

it('sends no fields where only the name changed', async () => {
  const { m, updated } = addressPage([{ ...SAVED, id: 'codex:fictional-renamed' }])
  await settle()

  m.q('connection-edit').click()
  await settle()
  type(document.querySelector('[data-cy=connection-name]')!, 'Corner model')
  await settle()
  document.querySelector<HTMLButtonElement>('[data-cy=connection-save]')!.click()
  await settle()

  expect(updated.mock.calls[0]![0]).not.toHaveProperty('fields')
})
